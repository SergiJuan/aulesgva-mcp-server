import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { defineTool, json, ts, type Ctx } from './kit.js';
import { htmlToText } from '../util/html.js';
import { mapLimit } from '../util/semaphore.js';

interface RawQuiz {
  id: number;
  coursemodule: number;
  course: number;
  name: string;
  intro?: string;
  timeopen: number;
  timeclose: number;
  timelimit: number;
  attempts: number;
  grademethod: number;
  grade: number;
  sumgrades: number;
}
interface RawAttempt {
  id: number;
  attempt: number;
  state: string;
  timestart: number;
  timefinish: number;
  sumgrades: number | null;
}

export function register(server: McpServer, ctx: Ctx) {
  defineTool(server, ctx, {
    name: 'aules_list_quizzes',
    title: 'List quizzes (cuestionarios) with my attempts',
    kind: 'read',
    description:
      'List quizzes of one course (or of all courses in progress), with open/close dates, time limit, allowed attempts and — optionally — my attempts and best grade. Taking a quiz through this MCP is intentionally NOT supported; only reading.',
    input: {
      course_id: z.number().int().optional(),
      include_attempts: z.boolean().default(true),
      only_open: z
        .boolean()
        .default(false)
        .describe('Only quizzes currently open or opening in the future.'),
    },
    handler: async ({ course_id, include_attempts, only_open }, c) => {
      let ids: number[];
      if (course_id) ids = [course_id];
      else {
        const r = await c.client.call<{ courses: Array<{ id: number }> }>(
          'core_course_get_enrolled_courses_by_timeline_classification',
          { classification: 'inprogress', limit: 0 },
        );
        ids = r.courses.map((x) => x.id);
      }
      const q = await c.client.call<{ quizzes: RawQuiz[] }>('mod_quiz_get_quizzes_by_courses', {
        courseids: ids,
      });
      const now = Date.now() / 1000;
      const list = q.quizzes.filter((x) => !only_open || !x.timeclose || x.timeclose > now);
      const userid = await c.client.userId();
      const rows = await mapLimit(list, 5, async (x) => {
        const base = {
          id: x.id,
          cmid: x.coursemodule,
          course_id: x.course,
          name: x.name,
          opens: ts(c, x.timeopen),
          closes: ts(c, x.timeclose),
          timeLimitMinutes: x.timelimit ? Math.round(x.timelimit / 60) : null,
          attemptsAllowed: x.attempts || 'unlimited',
          maxGrade: x.grade,
        };
        if (!include_attempts) return base;
        try {
          const at = await c.client.call<{ attempts: RawAttempt[] }>('mod_quiz_get_user_attempts', {
            quizid: x.id,
            userid,
            status: 'all',
            includepreviews: 0,
          });
          const best = await c.client.call<{ hasgrade: boolean; grade?: number }>(
            'mod_quiz_get_user_best_grade',
            { quizid: x.id, userid },
          );
          return {
            ...base,
            attempts: at.attempts.map((a) => ({
              attemptId: a.id,
              n: a.attempt,
              state: a.state,
              started: ts(c, a.timestart),
              finished: ts(c, a.timefinish),
              rawScore: a.sumgrades,
            })),
            bestGrade: best.hasgrade ? best.grade : null,
          };
        } catch (e) {
          return { ...base, attemptsError: (e as Error).message };
        }
      });
      return json(rows);
    },
  });

  defineTool(server, ctx, {
    name: 'aules_review_quiz_attempt',
    title: 'Review a finished quiz attempt',
    kind: 'read',
    description:
      'Read a FINISHED quiz attempt: questions, my answers, and — when the teacher allows review — correct answers and feedback. Use it to study mistakes.',
    input: {
      attempt_id: z.number().int().describe('Attempt id from aules_list_quizzes.'),
      page: z.number().int().default(-1).describe('-1 = all pages.'),
    },
    handler: async ({ attempt_id, page }, c) => {
      const r = await c.client.call<{
        grade: string;
        attempt: { state: string };
        questions: Array<{
          slot: number;
          type: string;
          status: string;
          mark?: string;
          maxmark?: number;
          html: string;
        }>;
        additionaldata?: unknown;
      }>('mod_quiz_get_attempt_review', { attemptid: attempt_id, page });
      return json({
        grade: r.grade,
        state: r.attempt.state,
        questions: r.questions.map((q) => ({
          slot: q.slot,
          type: q.type,
          status: q.status,
          mark: q.mark,
          maxMark: q.maxmark,
          content: htmlToText(q.html).slice(0, 3000),
        })),
      });
    },
  });
}
