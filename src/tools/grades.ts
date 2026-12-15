import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { courseIdField, defineTool, json, ts, type Ctx } from './kit.js';
import { cleanCourseName, htmlToText } from '../util/html.js';

export function register(server: McpServer, ctx: Ctx) {
  defineTool(server, ctx, {
    name: 'aules_get_grades',
    title: 'My grades in a course (calificaciones)',
    kind: 'read',
    description:
      'Grade report for one course: every graded item with my grade, range, percentage, weight and teacher feedback.',
    input: { course_id: courseIdField },
    handler: async ({ course_id }, c) => {
      const userid = await c.client.userId();
      const r = await c.client.call<{
        usergrades: Array<{
          gradeitems: Array<{
            itemname: string | null;
            itemtype: string;
            itemmodule?: string;
            cmid?: number;
            graderaw: number | null;
            gradeformatted: string;
            grademin: number;
            grademax: number;
            percentageformatted: string;
            weightformatted?: string;
            feedback?: string;
            gradedategraded?: number | null;
          }>;
        }>;
      }>('gradereport_user_get_grade_items', { courseid: course_id, userid });
      const items = r.usergrades[0]?.gradeitems ?? [];
      return json(
        items.map((g) => ({
          item: g.itemname ?? (g.itemtype === 'course' ? 'TOTAL DEL CURSO' : g.itemtype),
          module: g.itemmodule,
          cmid: g.cmid,
          grade: htmlToText(g.gradeformatted),
          range: `${g.grademin}–${g.grademax}`,
          percentage: g.percentageformatted,
          weight: g.weightformatted,
          feedback: htmlToText(g.feedback) || undefined,
          graded: ts(c, g.gradedategraded),
        })),
      );
    },
  });

  defineTool(server, ctx, {
    name: 'aules_grades_overview',
    title: 'Course totals across all subjects',
    kind: 'read',
    description: 'My final/total grade in every course in one call.',
    input: {},
    handler: async (_a, c) => {
      const userid = await c.client.userId();
      const [g, courses] = await Promise.all([
        c.client.call<{ grades: Array<{ courseid: number; grade: string; rawgrade: string }> }>(
          'gradereport_overview_get_course_grades',
          { userid },
        ),
        c.client.call<Array<{ id: number; fullname: string }>>('core_enrol_get_users_courses', {
          userid,
        }),
      ]);
      const names = new Map(courses.map((x) => [x.id, cleanCourseName(x.fullname)]));
      return json(
        g.grades.map((x) => ({
          course_id: x.courseid,
          course: names.get(x.courseid),
          grade: x.grade,
        })),
      );
    },
  });

  defineTool(server, ctx, {
    name: 'aules_course_completion',
    title: 'Course/activity completion progress',
    kind: 'read',
    description:
      'Completion status of every activity in a course (done/pending) and whether the course itself is complete.',
    input: { course_id: courseIdField },
    handler: async ({ course_id }, c) => {
      const userid = await c.client.userId();
      const [acts, course] = await Promise.all([
        c.client.call<{
          statuses: Array<{
            cmid: number;
            modname: string;
            instance: number;
            state: number;
            timecompleted: number;
            tracking: number;
          }>;
        }>('core_completion_get_activities_completion_status', { courseid: course_id, userid }),
        c.client
          .call<{ completionstatus?: { completed: boolean; completions: unknown[] } }>(
            'core_completion_get_course_completion_status',
            { courseid: course_id, userid },
          )
          .catch(() => null),
      ]);
      const label = ['pending', 'done', 'done (pass)', 'done (fail)'];
      return json({
        courseComplete: course?.completionstatus?.completed ?? null,
        activities: acts.statuses
          .filter((s) => s.tracking > 0)
          .map((s) => ({
            cmid: s.cmid,
            type: s.modname,
            state: label[s.state] ?? s.state,
            completed: ts(c, s.timecompleted),
          })),
        untracked: acts.statuses.filter((s) => s.tracking === 0).length,
      });
    },
  });
}
