import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  confirmField,
  courseIdField,
  defineTool,
  fail,
  json,
  text,
  ts,
  warningsOf,
  type Ctx,
} from './kit.js';
import { cleanCourseName, htmlToText } from '../util/html.js';
import { mapLimit } from '../util/semaphore.js';
import { formatLocal } from '../util/dates.js';

// ---- raw shapes -------------------------------------------------------------------------------
interface RawFile {
  filename: string;
  filesize: number;
  fileurl: string;
  mimetype?: string;
  timemodified?: number;
}
export interface RawAssign {
  id: number;
  cmid: number;
  course: number;
  name: string;
  intro: string;
  duedate: number;
  allowsubmissionsfromdate: number;
  cutoffdate: number;
  gradingduedate: number;
  grade: number;
  submissiondrafts: number;
  requiresubmissionstatement: number;
  teamsubmission: number;
  maxattempts: number;
  timelimit?: number;
  introattachments?: RawFile[];
  configs: Array<{ plugin: string; subtype: string; name: string; value: string }>;
}
interface RawPlugin {
  type: string;
  name: string;
  fileareas?: Array<{ area: string; files?: RawFile[] }>;
  editorfields?: Array<{ name: string; text: string; format: number }>;
}
export interface RawStatus {
  lastattempt?: {
    submission?: {
      status: string;
      timemodified: number;
      attemptnumber: number;
      plugins?: RawPlugin[];
    };
    submissionsenabled?: boolean;
    locked?: boolean;
    graded?: boolean;
    canedit?: boolean;
    cansubmit?: boolean;
    extensionduedate?: number | null;
    gradingstatus?: string;
  };
  feedback?: {
    gradefordisplay?: string;
    gradeddate?: number;
    plugins?: RawPlugin[];
  };
  assignmentdata?: { attachments?: { intro?: RawFile[] } };
  warnings?: unknown[];
}

// ---- helpers ----------------------------------------------------------------------------------
const cfgOf = (a: RawAssign, plugin: string, name: string) =>
  a.configs.find((c) => c.plugin === plugin && c.name === name)?.value;

export function summarizeStatus(st: RawStatus) {
  const la = st.lastattempt;
  const sub = la?.submission;
  const files = (sub?.plugins ?? [])
    .flatMap((p) => p.fileareas ?? [])
    .flatMap((a) => a.files ?? [])
    .map((f) => ({
      name: f.filename,
      bytes: f.filesize,
      url: f.fileurl,
      modified: f.timemodified,
    }));
  const onlineText = (sub?.plugins ?? [])
    .filter((p) => p.type === 'onlinetext')
    .flatMap((p) => p.editorfields ?? [])
    .map((f) => htmlToText(f.text))
    .filter(Boolean)
    .join('\n');
  const comments = (st.feedback?.plugins ?? [])
    .filter((p) => p.type === 'comments')
    .flatMap((p) => p.editorfields ?? [])
    .map((f) => htmlToText(f.text))
    .filter(Boolean);
  const submissionStatus = sub?.status ?? 'new'; // new | draft | submitted | reopened
  return {
    submissionStatus,
    delivered: submissionStatus === 'submitted',
    gradingStatus: la?.gradingstatus ?? 'notgraded',
    graded: !!la?.graded,
    grade: st.feedback?.gradefordisplay ? htmlToText(st.feedback.gradefordisplay) : null,
    teacherComments: comments,
    canEdit: !!la?.canedit,
    canSubmit: !!la?.cansubmit,
    locked: !!la?.locked,
    submissionsOpen: la?.submissionsenabled !== false,
    extensionDueDate: la?.extensionduedate ?? null,
    files,
    onlineText: onlineText || undefined,
    attempt: sub?.attemptnumber,
    lastModified: sub?.timemodified,
  };
}

let cache: { at: number; data: RawAssign[] } | undefined;
async function allAssignments(c: Ctx, force = false): Promise<RawAssign[]> {
  if (!force && cache && Date.now() - cache.at < 60_000) return cache.data;
  const r = await c.client.call<{
    courses: Array<{ id: number; fullname: string; shortname: string; assignments: RawAssign[] }>;
  }>('mod_assign_get_assignments');
  const data = r.courses.flatMap((co) =>
    co.assignments.map(
      (a) =>
        ({ ...a, course: co.id, courseName: co.fullname }) as RawAssign & { courseName: string },
    ),
  );
  cache = { at: Date.now(), data };
  return data;
}
export const clearAssignmentCache = () => (cache = undefined);

async function resolveAssignment(
  c: Ctx,
  a: { assignment_id?: number; cmid?: number },
): Promise<RawAssign & { courseName?: string }> {
  if (!a.assignment_id && !a.cmid) throw new Error('Provide assignment_id (instance id) or cmid.');
  let list = await allAssignments(c);
  let found = list.find((x) => (a.assignment_id ? x.id === a.assignment_id : x.cmid === a.cmid));
  if (!found) {
    list = await allAssignments(c, true);
    found = list.find((x) => (a.assignment_id ? x.id === a.assignment_id : x.cmid === a.cmid));
  }
  if (!found) throw new Error('Assignment not found (is it visible to you?).');
  return found as RawAssign & { courseName?: string };
}

const idFields = {
  assignment_id: z
    .number()
    .int()
    .optional()
    .describe(
      'Assignment instance id (the "instance" from course contents / "id" from aules_list_assignments).',
    ),
  cmid: z.number().int().optional().describe('Course module id (alternative to assignment_id).'),
};

async function inProgressCourseIds(c: Ctx): Promise<Set<number>> {
  const r = await c.client.call<{ courses: Array<{ id: number }> }>(
    'core_course_get_enrolled_courses_by_timeline_classification',
    {
      classification: 'inprogress',
      limit: 0,
    },
  );
  return new Set(r.courses.map((x) => x.id));
}

// ---- tools ------------------------------------------------------------------------------------
export function register(server: McpServer, ctx: Ctx) {
  defineTool(server, ctx, {
    name: 'aules_upcoming_deadlines',
    title: 'Upcoming deadlines (próximas entregas)',
    kind: 'read',
    description:
      'List actionable upcoming deadlines (assignments to hand in, quizzes that close, etc.) across all courses, soonest first, from Aules\' timeline. Already-submitted assignments normally do not appear. Start here for "what do I have to do / what is due this week".',
    input: {
      days_ahead: z
        .number()
        .int()
        .min(1)
        .max(730)
        .default(30)
        .describe('How many days into the future.'),
      include_overdue_days: z
        .number()
        .int()
        .min(0)
        .max(365)
        .default(14)
        .describe('Also include actionable items that were due up to N days ago.'),
      course_id: z.number().int().optional().describe('Restrict to one course.'),
      limit: z.number().int().min(1).max(200).default(50),
    },
    handler: async ({ days_ahead, include_overdue_days, course_id, limit }, c) => {
      const now = Math.floor(Date.now() / 1000);
      type Ev = {
        id: number;
        name: string;
        modulename?: string;
        instance?: number;
        timesort: number;
        component?: string;
        course?: { id: number; fullname: string; shortname: string };
        action?: { name: string; url: string; actionable: boolean };
        url?: string;
      };
      const events: Ev[] = [];
      let after: number | undefined;
      for (let i = 0; i < 6 && events.length < limit; i++) {
        const params: Record<string, unknown> = {
          timesortfrom: now - include_overdue_days * 86400,
          timesortto: now + days_ahead * 86400,
          limitnum: 50,
        };
        if (after) params.aftereventid = after;
        const r = await c.client.call<{ events: Ev[] }>(
          course_id
            ? 'core_calendar_get_action_events_by_course'
            : 'core_calendar_get_action_events_by_timesort',
          (course_id ? { ...params, courseid: course_id } : params) as never,
        );
        events.push(...r.events);
        if (r.events.length < 50) break;
        after = r.events[r.events.length - 1]?.id;
      }
      const items = events.slice(0, limit).map((e) => ({
        what: e.name.replace(/^Venciment de |^Vencimiento de /i, ''),
        type: e.modulename ?? e.component,
        cmid: e.instance,
        due: ts(c, e.timesort),
        overdue: e.timesort < now,
        course: e.course ? cleanCourseName(e.course.fullname) : undefined,
        course_id: e.course?.id,
        action: e.action?.name,
        url: e.action?.url ?? e.url,
      }));
      return json({ count: items.length, now: formatLocal(now, c.cfg.timezone), items });
    },
  });

  defineTool(server, ctx, {
    name: 'aules_list_assignments',
    title: 'List assignments (tareas) with status',
    kind: 'read',
    description:
      'List assignments across courses (or one course) with due date and MY submission status (new/draft/submitted), grading status and grade. Use `due` to filter. Statuses require one extra call per assignment, so for big lists narrow with course_id or due.',
    input: {
      course_id: z
        .number()
        .int()
        .optional()
        .describe('Only this course. Without it, only courses in progress are included.'),
      due: z
        .enum(['upcoming', 'overdue', 'nodue', 'all'])
        .default('upcoming')
        .describe('upcoming = due in the future; overdue = due date passed; nodue = no due date.'),
      only_pending: z.boolean().default(false).describe('Hide assignments already submitted.'),
      include_status: z.boolean().default(true),
      limit: z.number().int().min(1).max(100).default(40),
    },
    handler: async ({ course_id, due, only_pending, include_status, limit }, c) => {
      const now = Math.floor(Date.now() / 1000);
      const all = await allAssignments(c);
      const allowed = course_id ? new Set([course_id]) : await inProgressCourseIds(c);
      let list = (all as Array<RawAssign & { courseName?: string }>).filter((a) =>
        allowed.has(a.course),
      );
      list = list.filter((a) =>
        due === 'all'
          ? true
          : due === 'nodue'
            ? !a.duedate
            : due === 'upcoming'
              ? a.duedate > now
              : a.duedate > 0 && a.duedate <= now,
      );
      list.sort((a, b) => (a.duedate || Infinity) - (b.duedate || Infinity));
      const total = list.length;
      list = list.slice(0, limit);
      const rows = await mapLimit(list, 5, async (a) => {
        const base = {
          id: a.id,
          cmid: a.cmid,
          name: a.name,
          course: cleanCourseName(a.courseName),
          course_id: a.course,
          opens: ts(c, a.allowsubmissionsfromdate),
          due: ts(c, a.duedate),
          cutoff: ts(c, a.cutoffdate),
          needsFinalSubmit: a.submissiondrafts === 1,
        };
        if (!include_status) return base;
        try {
          const s = summarizeStatus(
            await c.client.call<RawStatus>('mod_assign_get_submission_status', { assignid: a.id }),
          );
          return {
            ...base,
            status: s.submissionStatus,
            graded: s.graded,
            grade: s.grade,
            filesSubmitted: s.files.length,
            canSubmit: s.canSubmit,
          };
        } catch (e) {
          return { ...base, status: 'unknown', error: (e as Error).message };
        }
      });
      const filtered = only_pending
        ? rows.filter((r) => !('status' in r) || (r as { status: string }).status !== 'submitted')
        : rows;
      return json({ total, shown: filtered.length, items: filtered });
    },
  });

  defineTool(server, ctx, {
    name: 'aules_get_assignment',
    title: 'Assignment details + my submission',
    kind: 'read',
    description:
      'Full details of one assignment: instructions, attached files, dates, submission rules (file types/limits, draft vs final), my current submission (files/text), grade and teacher feedback.',
    input: idFields,
    handler: async (args, c) => {
      const a = await resolveAssignment(c, args);
      const st = await c.client.call<RawStatus>('mod_assign_get_submission_status', {
        assignid: a.id,
      });
      const s = summarizeStatus(st);
      return json({
        id: a.id,
        cmid: a.cmid,
        name: a.name,
        course: cleanCourseName((a as { courseName?: string }).courseName),
        course_id: a.course,
        instructions: htmlToText(a.intro),
        attachments: [
          ...new Map(
            [...(a.introattachments ?? []), ...(st.assignmentdata?.attachments?.intro ?? [])].map(
              (f) => [f.fileurl, f],
            ),
          ).values(),
        ].map((f) => ({ name: f.filename, bytes: f.filesize, mime: f.mimetype, url: f.fileurl })),
        dates: {
          opens: ts(c, a.allowsubmissionsfromdate),
          due: ts(c, a.duedate),
          cutoff: ts(c, a.cutoffdate),
          gradingDue: ts(c, a.gradingduedate),
        },
        rules: {
          fileSubmissions: cfgOf(a, 'file', 'enabled') === '1',
          maxFiles: cfgOf(a, 'file', 'maxfilesubmissions'),
          maxFileBytes: cfgOf(a, 'file', 'maxsubmissionsizebytes'),
          allowedFileTypes: cfgOf(a, 'file', 'filetypeslist') || 'any',
          onlineText: cfgOf(a, 'onlinetext', 'enabled') === '1',
          needsFinalSubmit: a.submissiondrafts === 1,
          requiresStatement: a.requiresubmissionstatement === 1,
          teamSubmission: a.teamsubmission === 1,
          maxAttempts: a.maxattempts,
          maxGrade: a.grade >= 0 ? a.grade : `scale #${-a.grade}`,
        },
        mySubmission: s,
      });
    },
  });

  defineTool(server, ctx, {
    name: 'aules_save_submission',
    title: 'Save my submission (files / online text)',
    kind: 'write',
    irreversible: true,
    description:
      'Attach previously uploaded files (draft_itemid from aules_upload_file) and/or online text to MY submission of an assignment. If the assignment uses drafts (needsFinalSubmit=true) this only saves a DRAFT; call aules_submit_assignment afterwards to deliver. If it does not use drafts (common on Aules), saving DELIVERS immediately and REPLACES the files already handed in — the preview lists them. ALWAYS show the preview to the user and get their explicit approval before confirm=true.',
    input: {
      ...idFields,
      draft_itemid: z
        .number()
        .int()
        .optional()
        .describe('Draft area id returned by aules_upload_file.'),
      online_text: z
        .string()
        .optional()
        .describe('Text for the online-text submission (HTML or plain text).'),
      confirm: confirmField,
    },
    handler: async (args, c) => {
      const a = await resolveAssignment(c, args);
      if (!args.draft_itemid && !args.online_text)
        return fail('Nothing to save: pass draft_itemid and/or online_text.');
      const files = args.draft_itemid
        ? (c.drafts.get(args.draft_itemid) ?? [
            '(unknown files — draft not uploaded in this session)',
          ])
        : [];
      const final = a.submissiondrafts !== 1;
      const current = summarizeStatus(
        await c.client.call<RawStatus>('mod_assign_get_submission_status', { assignid: a.id }),
      );
      const preview = {
        assignment: a.name,
        due: ts(c, a.duedate),
        files,
        onlineTextChars: args.online_text?.length,
        effect: final
          ? 'FINAL: this assignment has no draft step, saving delivers it.'
          : 'Saves as DRAFT (not yet delivered).',
        currentlySubmitted: current.files.map((f) => f.name),
        replacesExistingSubmission: current.files.length > 0 || !!current.onlineText,
        alreadyDelivered: current.delivered,
      };
      if (!args.confirm)
        return text(
          `PREVIEW (nothing changed yet). Ask the user to approve, then call again with confirm=true.\n${JSON.stringify(preview, null, 2)}`,
        );
      const plugindata: Record<string, unknown> = {};
      if (args.draft_itemid) plugindata.files_filemanager = args.draft_itemid;
      if (args.online_text !== undefined) {
        const itemid = await c.client
          .call<number | { itemid: number }>('core_files_get_unused_draft_itemid')
          .catch(() => 0);
        plugindata.onlinetext_editor = {
          text: args.online_text,
          format: 1,
          itemid: typeof itemid === 'number' ? itemid : itemid.itemid,
        };
      }
      const r = await c.client.call('mod_assign_save_submission', {
        assignmentid: a.id,
        plugindata: plugindata as never,
      });
      const w = warningsOf(r);
      if (Array.isArray(r) && r.length) return fail(`Aules refused: ${JSON.stringify(r)}`);
      return json({
        saved: true,
        ...preview,
        warnings: w,
        next: final ? 'Delivered.' : 'Now call aules_submit_assignment to deliver it.',
      });
    },
  });

  defineTool(server, ctx, {
    name: 'aules_submit_assignment',
    title: 'Deliver (submit) my assignment',
    kind: 'write',
    irreversible: true,
    description:
      'Finalize and deliver my draft submission ("Enviar tarea"). After this the student normally cannot edit it. Only call with confirm=true after the user has explicitly approved delivering THIS assignment; run once with confirm=false to get the preview (files, due date, whether it would be late).',
    input: {
      ...idFields,
      accept_statement: z
        .boolean()
        .default(false)
        .describe(
          'Set true to accept the submission statement ("this is my own work") when the assignment requires it. Only the user may decide this.',
        ),
      confirm: confirmField,
    },
    handler: async (args, c) => {
      const a = await resolveAssignment(c, args);
      const s = summarizeStatus(
        await c.client.call<RawStatus>('mod_assign_get_submission_status', { assignid: a.id }),
      );
      const now = Math.floor(Date.now() / 1000);
      const preview = {
        assignment: a.name,
        status: s.submissionStatus,
        files: s.files.map((f) => f.name),
        hasOnlineText: !!s.onlineText,
        due: ts(c, a.duedate),
        late: a.duedate > 0 && now > a.duedate,
        requiresStatement: a.requiresubmissionstatement === 1,
      };
      if (s.submissionStatus === 'submitted')
        return text(`Already delivered.\n${JSON.stringify(preview, null, 2)}`);
      if (s.submissionStatus === 'new')
        return fail(
          'There is no draft to submit yet. Use aules_upload_file + aules_save_submission first.',
        );
      if (!args.confirm)
        return text(
          `PREVIEW (nothing delivered yet). Ask the user for explicit approval, then call again with confirm=true${preview.requiresStatement ? ' and accept_statement=true' : ''}.\n${JSON.stringify(preview, null, 2)}`,
        );
      if (preview.requiresStatement && !args.accept_statement)
        return fail(
          'This assignment requires accepting the submission statement; the user must approve it (accept_statement=true).',
        );
      const r = await c.client.call('mod_assign_submit_for_grading', {
        assignmentid: a.id,
        acceptsubmissionstatement: args.accept_statement ? 1 : 0,
      });
      if (Array.isArray(r) && r.length) return fail(`Aules refused: ${JSON.stringify(r)}`);
      return json({ delivered: true, ...preview });
    },
  });

  defineTool(server, ctx, {
    name: 'aules_remove_submission',
    title: 'Remove my submission',
    kind: 'write',
    irreversible: true,
    description:
      'Delete MY current submission content (files/text) of an assignment, if Aules still allows editing. Requires confirm=true after explicit user approval.',
    input: { ...idFields, confirm: confirmField },
    handler: async (args, c) => {
      const a = await resolveAssignment(c, args);
      if (!args.confirm)
        return text(
          `PREVIEW: would remove my submission of "${a.name}" (due ${ts(c, a.duedate)}). Ask the user, then call again with confirm=true.`,
        );
      // NB: unlike the other assign functions, this one takes `assignid` (verified against Aules).
      const r = await c.client.call<{ status?: boolean; warnings?: unknown[] }>(
        'mod_assign_remove_submission',
        { userid: await c.client.userId(), assignid: a.id },
      );
      if (r.status === false || r.warnings?.length)
        return fail(`Aules refused: ${JSON.stringify(r)}`);
      return json({ removed: true, assignment: a.name });
    },
  });

  defineTool(server, ctx, {
    name: 'aules_course_assignments_summary',
    title: 'Per-course assignment counters',
    kind: 'read',
    description:
      'For each course in progress: how many assignments exist, how many are delivered, pending, overdue and without due date. Good for "how am I doing in each subject".',
    input: { course_id: courseIdField.optional() },
    handler: async ({ course_id }, c) => {
      const now = Math.floor(Date.now() / 1000);
      const all = (await allAssignments(c)) as Array<RawAssign & { courseName?: string }>;
      const allowed = course_id ? new Set([course_id]) : await inProgressCourseIds(c);
      const mine = all.filter((a) => allowed.has(a.course));
      const statuses = await mapLimit(mine, 6, async (a) => {
        try {
          return summarizeStatus(
            await c.client.call<RawStatus>('mod_assign_get_submission_status', { assignid: a.id }),
          );
        } catch {
          return undefined;
        }
      });
      const by = new Map<
        number,
        {
          course: string;
          total: number;
          delivered: number;
          draft: number;
          notStarted: number;
          overdueNotDelivered: number;
          noDueDate: number;
          graded: number;
        }
      >();
      mine.forEach((a, i) => {
        const s = statuses[i];
        const r = by.get(a.course) ?? {
          course: cleanCourseName(a.courseName) || String(a.course),
          total: 0,
          delivered: 0,
          draft: 0,
          notStarted: 0,
          overdueNotDelivered: 0,
          noDueDate: 0,
          graded: 0,
        };
        r.total++;
        if (!a.duedate) r.noDueDate++;
        if (s?.delivered) r.delivered++;
        else {
          if (s?.submissionStatus === 'draft') r.draft++;
          else r.notStarted++;
          if (a.duedate && a.duedate < now) r.overdueNotDelivered++;
        }
        if (s?.graded) r.graded++;
        by.set(a.course, r);
      });
      return json([...by.entries()].map(([id, v]) => ({ course_id: id, ...v })));
    },
  });
}
