import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { defineTool, json, ts, type Ctx } from './kit.js';
import { cleanCourseName, htmlToText } from '../util/html.js';

export function register(server: McpServer, ctx: Ctx) {
  defineTool(server, ctx, {
    name: 'aules_calendar_month',
    title: 'Calendar of a month',
    kind: 'read',
    description:
      'All calendar events (assignment due dates, quiz openings/closings, sessions, personal events) of a month, grouped by day. Includes already-submitted items, unlike aules_upcoming_deadlines.',
    input: {
      year: z.number().int().min(2000).max(2100).optional(),
      month: z.number().int().min(1).max(12).optional(),
      course_id: z.number().int().optional(),
    },
    handler: async ({ year, month, course_id }, c) => {
      const now = new Date();
      const r = await c.client.call<{
        weeks: Array<{
          days: Array<{
            mday: number;
            events: Array<{
              name: string;
              modulename?: string;
              timestart: number;
              course?: { shortname: string };
              url?: string;
              eventtype?: string;
            }>;
          }>;
        }>;
      }>('core_calendar_get_calendar_monthly_view', {
        year: year ?? now.getFullYear(),
        month: month ?? now.getMonth() + 1,
        courseid: course_id ?? 1,
        includenavigation: 0,
      });
      const days = r.weeks.flatMap((w) => w.days).filter((d) => d.events.length);
      return json(
        days.map((d) => ({
          day: d.mday,
          events: d.events.map((e) => ({
            name: htmlToText(e.name),
            type: e.modulename ?? e.eventtype,
            at: ts(c, e.timestart),
            course: cleanCourseName(e.course?.shortname),
            url: e.url,
          })),
        })),
      );
    },
  });
}
