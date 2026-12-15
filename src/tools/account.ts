import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { defineTool, json, type Ctx } from './kit.js';

interface SiteInfo {
  sitename: string;
  release: string;
  userid: number;
  username: string;
  fullname: string;
  lang: string;
  userpictureurl: string;
  functions: Array<{ name: string }>;
  usercanmanageownfiles: boolean;
  userquota: number;
}

export function register(server: McpServer, ctx: Ctx) {
  defineTool(server, ctx, {
    name: 'aules_whoami',
    title: 'Who am I on Aules',
    kind: 'read',
    description:
      'Show the logged-in Aules user, the Moodle version, whether write operations are enabled in this MCP server, and capability counts. Call this first to check the connection works.',
    input: {},
    handler: async (_a, c) => {
      const s = await c.client.call<SiteInfo>('core_webservice_get_site_info');
      return json({
        site: s.sitename,
        moodle: s.release,
        user: { id: s.userid, username: s.username, fullname: s.fullname },
        lang: s.lang,
        timezone: c.cfg.timezone,
        writesEnabled: c.cfg.allowWrites,
        localFilesEnabled: c.cfg.allowLocalFiles,
        webServiceFunctions: s.functions.length,
      });
    },
  });

  defineTool(server, ctx, {
    name: 'aules_list_ws_functions',
    title: 'List Aules web service functions',
    kind: 'read',
    description:
      'List the Moodle web service functions this account may call (optionally filtered by substring). Use together with aules_ws_call to reach data that has no dedicated tool.',
    input: {
      filter: z.string().optional().describe('Substring filter, e.g. "forum" or "mod_quiz".'),
    },
    handler: async ({ filter }, c) => {
      const s = await c.client.call<SiteInfo>('core_webservice_get_site_info');
      const names = s.functions
        .map((f) => f.name)
        .filter((n) => !filter || n.includes(filter))
        .sort();
      return json({ count: names.length, functions: names });
    },
  });

  defineTool(server, ctx, {
    name: 'aules_ws_call',
    title: 'Call a read-only Moodle web service function',
    kind: 'read',
    description:
      'Advanced escape hatch: call any READ-ONLY Moodle web service function (name must contain "_get_") with raw parameters. Parameters use Moodle\'s JSON shape, e.g. {"courseids":[123]}. Writes are not possible through this tool.',
    input: {
      function: z
        .string()
        .regex(/^[a-z0-9_]+$/)
        .describe('Function name, e.g. mod_forum_get_forums_by_courses'),
      params: z
        .record(z.string(), z.unknown())
        .default({})
        .describe('Raw Moodle parameters as JSON.'),
    },
    handler: async ({ function: fn, params }, c) => {
      if (!fn.includes('_get_') && !fn.includes('_search_')) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: 'Only functions containing "_get_" or "_search_" are allowed here.',
            },
          ],
        };
      }
      const r = await c.client.call(fn, params as never);
      const s = JSON.stringify(r, null, 2);
      return {
        content: [
          { type: 'text', text: s.length > 60_000 ? s.slice(0, 60_000) + '\n…[truncated]' : s },
        ],
      };
    },
  });
}
