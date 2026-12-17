import { describe, expect, it, vi } from 'vitest';
import { MoodleClient } from '../src/moodle/client.js';

const cfg = {
  baseUrl: 'https://x.test/fp',
  token: 'T',
  service: 'moodle_mobile_app',
  hideGeneralSection: true,
};
const ok = (b: unknown) =>
  new Response(JSON.stringify(b), { headers: { 'content-type': 'application/json' } });

const contents = [
  {
    id: 1,
    section: 0,
    name: 'General',
    summary: 'secret',
    modules: [
      {
        id: 100,
        modname: 'resource',
        instance: 5,
        name: 'Calendario',
        contents: [
          {
            type: 'file',
            fileurl: 'https://x.test/fp/pluginfile.php/555/mod_resource/content/0/a.pdf',
          },
        ],
      },
      { id: 101, modname: 'forum', instance: 9, name: 'Avisos' },
      { id: 102, modname: 'assign', instance: 7, name: 'Tarea general' },
    ],
  },
  {
    id: 2,
    section: 1,
    name: 'Tema 1',
    summary: '',
    modules: [{ id: 200, modname: 'assign', instance: 8, name: 'Tarea 1' }],
  },
];

function client() {
  const f = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const fn = (init?.body as URLSearchParams).get('wsfunction');
    switch (fn) {
      case 'core_course_get_enrolled_courses_by_timeline_classification':
        return ok({ courses: [{ id: 1 }] });
      case 'core_course_get_contents':
        return ok(contents);
      case 'mod_forum_get_forums_by_courses':
        return ok([
          { id: 9, cmid: 101, name: 'Avisos' },
          { id: 10, cmid: 201, name: 'Dudas' },
        ]);
      case 'mod_assign_get_assignments':
        return ok({
          courses: [
            {
              id: 1,
              assignments: [
                { id: 7, cmid: 102, name: 'Tarea general' },
                { id: 8, cmid: 200, name: 'Tarea 1' },
              ],
            },
          ],
        });
      case 'core_calendar_get_action_events_by_timesort':
        return ok({
          events: [
            { name: 'a', modulename: 'assign', instance: 7 },
            { name: 'b', modulename: 'assign', instance: 8 },
            { name: 'c', url: 'https://x.test/fp/mod/forum/view.php?id=101' },
          ],
        });
      default:
        return ok({});
    }
  });
  return { c: new MoodleClient(cfg, f as unknown as typeof fetch), f };
}

describe('General section filter', () => {
  it('drops section 0 from the course contents', async () => {
    const { c } = client();
    const r = await c.call<Array<{ section: number }>>('core_course_get_contents', { courseid: 1 });
    expect(r.map((s) => s.section)).toEqual([1]);
    expect(JSON.stringify(r)).not.toMatch(/Calendario|secret|Avisos/);
  });

  it('removes section-0 activities from other listings, by cmid and by instance', async () => {
    const { c } = client();
    const forums = await c.call<Array<{ name: string }>>('mod_forum_get_forums_by_courses', {});
    expect(forums.map((x) => x.name)).toEqual(['Dudas']);
    const a = await c.call<{ courses: Array<{ assignments: Array<{ name: string }> }> }>(
      'mod_assign_get_assignments',
      {},
    );
    expect(a.courses[0]!.assignments.map((x) => x.name)).toEqual(['Tarea 1']);
    const ev = await c.call<{ events: Array<{ name: string }> }>(
      'core_calendar_get_action_events_by_timesort',
      {},
    );
    expect(ev.events.map((x) => x.name)).toEqual(['b']);
  });

  it('refuses requests that point at a section-0 activity', async () => {
    const { c } = client();
    await expect(c.call('mod_assign_get_submission_status', { assignid: 7 })).rejects.toMatchObject(
      {
        errorcode: 'hiddensection',
      },
    );
    await expect(c.call('mod_forum_get_forum_discussions', { forumid: 9 })).rejects.toMatchObject({
      errorcode: 'hiddensection',
    });
  });

  it('refuses to download files of section 0', async () => {
    const { c } = client();
    await expect(
      c.download('https://x.test/fp/pluginfile.php/555/mod_resource/content/0/a.pdf'),
    ).rejects.toMatchObject({ errorcode: 'hiddensection' });
  });

  it('does nothing when disabled', async () => {
    const f = vi.fn(async () => ok(contents));
    const c = new MoodleClient({ ...cfg, hideGeneralSection: false }, f as unknown as typeof fetch);
    const r = await c.call<unknown[]>('core_course_get_contents', { courseid: 1 });
    expect(r).toHaveLength(2);
  });
});
