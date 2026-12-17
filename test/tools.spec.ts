import { describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/server.js';
import { clearAssignmentCache, summarizeStatus } from '../src/tools/assignments.js';
import type { Config } from '../src/config.js';
import type { MoodleClient } from '../src/moodle/client.js';

const baseCfg: Config = {
  baseUrl: 'https://x.test/fp',
  service: 'moodle_mobile_app',
  timezone: 'Europe/Madrid',
  allowWrites: true,
  allowLocalFiles: false,
  hideGeneralSection: true,
  downloadDir: '/tmp/x',
  maxInlineBytes: 1000,
  host: '127.0.0.1',
  port: 3000,
  logLevel: 'silent',
  allowQueryToken: false,
  allowedHosts: [],
  allowedIps: [],
  rateLimitPerMinute: 120,
};

const assignment = {
  id: 7,
  cmid: 70,
  course: 1,
  name: 'Tarea 1',
  intro: '<p>Hola</p>',
  duedate: 4102444800,
  allowsubmissionsfromdate: 0,
  cutoffdate: 0,
  gradingduedate: 0,
  grade: 10,
  submissiondrafts: 1,
  requiresubmissionstatement: 0,
  teamsubmission: 0,
  maxattempts: -1,
  configs: [],
};

function fakeClient(status: unknown) {
  const call = vi.fn(async (fn: string, _params?: unknown) => {
    if (fn === 'mod_assign_get_assignments')
      return { courses: [{ id: 1, fullname: 'Curso', shortname: 'c', assignments: [assignment] }] };
    if (fn === 'mod_assign_get_submission_status') return status;
    if (fn === 'core_files_get_unused_draft_itemid') return 99;
    return [];
  });
  return {
    call,
    userId: async () => 1,
    upload: vi.fn(),
    download: vi.fn(),
  } as unknown as MoodleClient & { call: typeof call };
}

async function connect(client: MoodleClient, cfg: Config) {
  const server = createServer(client, cfg);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const c = new Client({ name: 't', version: '0' });
  await c.connect(b);
  return c;
}
const textOf = (r: unknown) => (r as { content: Array<{ text: string }> }).content[0]!.text;

describe('tools', () => {
  it('registers every tool with read/write annotations', async () => {
    const c = await connect(fakeClient({}), baseCfg);
    const { tools } = await c.listTools();
    expect(tools.length).toBeGreaterThan(30);
    expect(
      tools.find((t) => t.name === 'aules_submit_assignment')?.annotations?.destructiveHint,
    ).toBe(true);
    expect(tools.find((t) => t.name === 'aules_list_courses')?.annotations?.readOnlyHint).toBe(
      true,
    );
  });

  it('refuses writes when AULES_ALLOW_WRITES is off', async () => {
    clearAssignmentCache();
    const cl = fakeClient({});
    const c = await connect(cl, { ...baseCfg, allowWrites: false });
    const r = await c.callTool({
      name: 'aules_submit_assignment',
      arguments: { assignment_id: 7, confirm: true },
    });
    expect(r.isError).toBe(true);
    expect(cl.call).not.toHaveBeenCalled();
  });

  it('submit: previews without confirm and never calls submit_for_grading', async () => {
    clearAssignmentCache();
    const cl = fakeClient({
      lastattempt: {
        submission: { status: 'draft', timemodified: 1, attemptnumber: 0, plugins: [] },
        canedit: true,
      },
    });
    const c = await connect(cl, baseCfg);
    const r = await c.callTool({
      name: 'aules_submit_assignment',
      arguments: { assignment_id: 7 },
    });
    expect(textOf(r)).toContain('PREVIEW');
    expect(cl.call.mock.calls.map((x) => x[0])).not.toContain('mod_assign_submit_for_grading');
  });

  it('submit: with confirm calls submit_for_grading exactly once', async () => {
    clearAssignmentCache();
    const cl = fakeClient({
      lastattempt: {
        submission: { status: 'draft', timemodified: 1, attemptnumber: 0, plugins: [] },
      },
    });
    const c = await connect(cl, baseCfg);
    const r = await c.callTool({
      name: 'aules_submit_assignment',
      arguments: { assignment_id: 7, confirm: true },
    });
    expect(r.isError).toBeFalsy();
    expect(cl.call.mock.calls.filter((x) => x[0] === 'mod_assign_submit_for_grading')).toHaveLength(
      1,
    );
  });

  it('submit: nothing to submit when there is no draft', async () => {
    clearAssignmentCache();
    const c = await connect(
      fakeClient({ lastattempt: { submission: { status: 'new' } } }),
      baseCfg,
    );
    const r = await c.callTool({
      name: 'aules_submit_assignment',
      arguments: { assignment_id: 7, confirm: true },
    });
    expect(r.isError).toBe(true);
  });

  it('save_submission: preview first, then saves the draft area', async () => {
    clearAssignmentCache();
    const cl = fakeClient({});
    const c = await connect(cl, baseCfg);
    const p = await c.callTool({
      name: 'aules_save_submission',
      arguments: { assignment_id: 7, draft_itemid: 123 },
    });
    expect(textOf(p)).toContain('PREVIEW');
    expect(cl.call.mock.calls.map((x) => x[0])).not.toContain('mod_assign_save_submission');
    await c.callTool({
      name: 'aules_save_submission',
      arguments: { assignment_id: 7, draft_itemid: 123, confirm: true },
    });
    const save = cl.call.mock.calls.find((x) => x[0] === 'mod_assign_save_submission')!;
    expect(save[1]).toMatchObject({ assignmentid: 7, plugindata: { files_filemanager: 123 } });
  });

  it('ws_call rejects non-read functions', async () => {
    const c = await connect(fakeClient({}), baseCfg);
    const r = await c.callTool({
      name: 'aules_ws_call',
      arguments: { function: 'mod_assign_save_submission', params: {} },
    });
    expect(r.isError).toBe(true);
  });
});

describe('summarizeStatus', () => {
  it('extracts files, grade and teacher comments', () => {
    const s = summarizeStatus({
      lastattempt: {
        submission: {
          status: 'submitted',
          timemodified: 5,
          attemptnumber: 0,
          plugins: [
            {
              type: 'file',
              name: 'f',
              fileareas: [
                {
                  area: 'submission_files',
                  files: [{ filename: 'a.pdf', filesize: 3, fileurl: 'u' }],
                },
              ],
            },
          ],
        },
        graded: true,
        gradingstatus: 'graded',
      },
      feedback: {
        gradefordisplay: '<b>8,00</b> / 10',
        plugins: [
          {
            type: 'comments',
            name: 'c',
            editorfields: [{ name: 'comments', text: '<p>Bien</p>', format: 1 }],
          },
        ],
      },
    });
    expect(s).toMatchObject({
      delivered: true,
      graded: true,
      grade: '8,00 / 10',
      teacherComments: ['Bien'],
    });
    expect(s.files[0]?.name).toBe('a.pdf');
  });
});
