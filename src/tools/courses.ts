import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { courseIdField, defineTool, json, ts, type Ctx } from './kit.js';
import { cleanCourseName, htmlToText } from '../util/html.js';

interface RawCourse {
  id: number;
  fullname: string;
  shortname: string;
  startdate: number;
  enddate: number;
  progress?: number | null;
  hidden?: boolean;
  isfavourite?: boolean;
  viewurl?: string;
  summary?: string;
  category?: number;
}

export interface RawModule {
  id: number;
  name: string;
  modname: string;
  instance: number;
  url?: string;
  visible: number;
  uservisible: boolean;
  description?: string;
  completion?: number;
  completiondata?: { state: number; timecompleted: number };
  dates?: Array<{ label: string; timestamp: number; dataid?: string }>;
  contents?: Array<{
    type: string;
    filename: string;
    filesize: number;
    fileurl?: string;
    mimetype?: string;
    timemodified?: number;
  }>;
  availabilityinfo?: string;
}
interface RawSection {
  id: number;
  name: string;
  section: number;
  visible: number;
  summary: string;
  uservisible?: boolean;
  modules: RawModule[];
}

export function register(server: McpServer, ctx: Ctx) {
  defineTool(server, ctx, {
    name: 'aules_list_courses',
    title: 'List my courses (módulos/asignaturas)',
    kind: 'read',
    description:
      'List the courses/subjects the user is enrolled in, with progress and dates. By default only courses in progress. Use the returned course ids in the other tools.',
    input: {
      classification: z
        .enum(['inprogress', 'future', 'past', 'all', 'favourites', 'hidden'])
        .default('inprogress')
        .describe('Which courses to list.'),
    },
    handler: async ({ classification }, c) => {
      const r = await c.client.call<{ courses: RawCourse[] }>(
        'core_course_get_enrolled_courses_by_timeline_classification',
        {
          classification,
          limit: 0,
          sort: 'fullname',
        },
      );
      return json(
        r.courses.map((x) => ({
          id: x.id,
          name: cleanCourseName(x.fullname),
          progressPercent: x.progress ?? null,
          start: ts(c, x.startdate),
          end: x.enddate ? ts(c, x.enddate) : null,
          favourite: x.isfavourite ?? false,
          url: x.viewurl,
        })),
      );
    },
  });

  defineTool(server, ctx, {
    name: 'aules_get_course_contents',
    title: 'Get course contents (sections and activities)',
    kind: 'read',
    description:
      'Return the structure of a course: sections and their activities/resources (assignments, quizzes, files, forums, URLs, labels), with ids (cmid = course module id, instance = id for module-specific tools), completion state, dates and attached files. Filter by activity type to keep it short.',
    input: {
      course_id: courseIdField,
      modname: z
        .string()
        .optional()
        .describe(
          'Only this activity type, e.g. assign, quiz, resource, folder, forum, url, page, label, bigbluebuttonbn.',
        ),
      section: z
        .number()
        .int()
        .optional()
        .describe('Only the section with this number. Section 0 (General) is always hidden.'),
      hidden: z.boolean().default(false).describe('Also show activities the user cannot see.'),
      with_files: z.boolean().default(true).describe('Include attached file names/sizes/urls.'),
    },
    handler: async ({ course_id, modname, section, hidden, with_files }, c) => {
      const secs = await c.client.call<RawSection[]>('core_course_get_contents', {
        courseid: course_id,
      });
      const out = secs
        .filter((s) => section === undefined || s.section === section)
        .map((s) => ({
          section: s.section,
          name: s.name,
          summary: htmlToText(s.summary).slice(0, 500) || undefined,
          activities: s.modules
            .filter((m) => (!modname || m.modname === modname) && (hidden || m.uservisible))
            .map((m) => ({
              cmid: m.id,
              type: m.modname,
              instance: m.instance,
              name: m.name,
              url: m.url,
              description: htmlToText(m.description).slice(0, 600) || undefined,
              visible: m.uservisible,
              restriction: m.availabilityinfo ? htmlToText(m.availabilityinfo) : undefined,
              completion:
                m.completion && m.completiondata
                  ? (['pending', 'done', 'done (pass)', 'done (fail)'][m.completiondata.state] ??
                    m.completiondata.state)
                  : undefined,
              dates: m.dates?.map((d) => ({ label: d.label, when: ts(c, d.timestamp) })),
              files: with_files
                ? m.contents
                    ?.filter((f) => f.type === 'file')
                    .map((f) => ({
                      name: f.filename,
                      bytes: f.filesize,
                      mime: f.mimetype,
                      url: f.fileurl,
                    }))
                : undefined,
            })),
        }))
        .filter((s) => s.activities.length > 0 || (!modname && s.summary));
      return json(out);
    },
  });

  defineTool(server, ctx, {
    name: 'aules_course_overview',
    title: 'Course overview (counts of everything)',
    kind: 'read',
    description:
      'Quick inventory of a course: how many assignments, quizzes, resources, forums, etc. there are per section. Use it to answer "how many tasks/blocks does this subject have".',
    input: { course_id: courseIdField },
    handler: async ({ course_id }, c) => {
      const secs = await c.client.call<RawSection[]>('core_course_get_contents', {
        courseid: course_id,
      });
      const totals: Record<string, number> = {};
      const sections = secs.map((s) => {
        const counts: Record<string, number> = {};
        for (const m of s.modules.filter((x) => x.uservisible)) {
          counts[m.modname] = (counts[m.modname] ?? 0) + 1;
          totals[m.modname] = (totals[m.modname] ?? 0) + 1;
        }
        return { section: s.section, name: s.name, counts };
      });
      return json({ course_id, sectionCount: secs.length, totals, sections });
    },
  });

  defineTool(server, ctx, {
    name: 'aules_get_page',
    title: 'Read a "Page" activity',
    kind: 'read',
    description:
      'Read the text content of Moodle "Page" activities of a course (optionally only one by cmid).',
    input: {
      course_id: courseIdField,
      cmid: z.number().int().optional().describe('Course module id of the page.'),
    },
    handler: async ({ course_id, cmid }, c) => {
      const r = await c.client.call<{
        pages: Array<{ coursemodule: number; name: string; content: string; timemodified: number }>;
      }>('mod_page_get_pages_by_courses', { courseids: [course_id] });
      return json(
        r.pages
          .filter((p) => !cmid || p.coursemodule === cmid)
          .map((p) => ({
            cmid: p.coursemodule,
            name: p.name,
            modified: ts(c, p.timemodified),
            content: htmlToText(p.content),
          })),
      );
    },
  });

  defineTool(server, ctx, {
    name: 'aules_list_links',
    title: 'List URL activities of a course',
    kind: 'read',
    description: 'List the external links (URL activities) published in a course.',
    input: { course_id: courseIdField },
    handler: async ({ course_id }, c) => {
      const r = await c.client.call<{
        urls: Array<{ coursemodule: number; name: string; externalurl: string; intro: string }>;
      }>('mod_url_get_urls_by_courses', { courseids: [course_id] });
      return json(
        r.urls.map((u) => ({
          cmid: u.coursemodule,
          name: u.name,
          url: u.externalurl,
          description: htmlToText(u.intro).slice(0, 300) || undefined,
        })),
      );
    },
  });

  defineTool(server, ctx, {
    name: 'aules_list_participants',
    title: 'List course participants (teachers/classmates)',
    kind: 'read',
    description:
      'List the people enrolled in a course with their roles (find the teacher to message). May be restricted by Aules for students; returns an error if not allowed.',
    input: {
      course_id: courseIdField,
      role: z
        .string()
        .optional()
        .describe('Filter by role shortname, e.g. editingteacher, teacher, student.'),
    },
    handler: async ({ course_id, role }, c) => {
      const users = await c.client.call<
        Array<{
          id: number;
          fullname: string;
          email?: string;
          roles?: Array<{ shortname: string; name: string }>;
          lastaccess?: number;
        }>
      >('core_enrol_get_enrolled_users', { courseid: course_id });
      return json(
        users
          .filter((u) => !role || u.roles?.some((r) => r.shortname === role))
          .map((u) => ({
            id: u.id,
            name: u.fullname,
            roles: u.roles?.map((r) => r.shortname),
            email: u.email,
          })),
      );
    },
  });

  defineTool(server, ctx, {
    name: 'aules_mark_activity_complete',
    title: 'Mark an activity as done / not done',
    kind: 'write',
    description:
      'Manually mark an activity (by cmid) as completed or not, for activities whose completion is set to manual. Requires AULES_ALLOW_WRITES.',
    input: {
      cmid: z.number().int().describe('Course module id.'),
      completed: z.boolean().default(true),
    },
    handler: async ({ cmid, completed }, c) => {
      const r = await c.client.call('core_completion_update_activity_completion_status_manually', {
        cmid,
        completed,
      });
      return json(r);
    },
  });
}
