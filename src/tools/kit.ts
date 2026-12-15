import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z, type ZodRawShape } from 'zod';
import type { Config } from '../config.js';
import type { MoodleClient } from '../moodle/client.js';
import { MoodleError } from '../moodle/errors.js';
import { log } from '../util/log.js';
import { when } from '../util/dates.js';

export interface Ctx {
  client: MoodleClient;
  cfg: Config;
  /** Draft areas uploaded in this session: itemid -> file names (for previews). */
  drafts: Map<number, string[]>;
}

export const text = (s: string): CallToolResult => ({ content: [{ type: 'text', text: s }] });
export const json = (v: unknown): CallToolResult => text(JSON.stringify(v, null, 2));
export const fail = (s: string): CallToolResult => ({
  isError: true,
  content: [{ type: 'text', text: s }],
});

export const ts = (ctx: Ctx, t: number | null | undefined) => when(t, ctx.cfg.timezone);

interface ToolDef<S extends ZodRawShape> {
  name: string;
  title: string;
  description: string;
  input: S;
  /** read = harmless; write = changes something on Aules (needs AULES_ALLOW_WRITES and confirm=true). */
  kind: 'read' | 'write';
  /** For write tools that cannot be undone (final submission, sending a message). */
  irreversible?: boolean;
  handler: (args: z.infer<z.ZodObject<S>>, ctx: Ctx) => Promise<CallToolResult>;
}

export const confirmField = z
  .boolean()
  .default(false)
  .describe(
    'Must be true to actually perform the change. Leave false first to get a preview, then ask the user for approval.',
  );

/** Register a tool with uniform error handling, annotations and write-safety. */
export function defineTool<S extends ZodRawShape>(
  server: McpServer,
  ctx: Ctx,
  def: ToolDef<S>,
): void {
  server.registerTool(
    def.name,
    {
      title: def.title,
      description: def.description,
      inputSchema: def.input,
      annotations: {
        readOnlyHint: def.kind === 'read',
        destructiveHint: def.kind === 'write' && !!def.irreversible,
        idempotentHint: def.kind === 'read',
        openWorldHint: true,
      },
    },
    (async (args: unknown) => {
      try {
        if (def.kind === 'write' && !ctx.cfg.allowWrites) {
          return fail(
            'Write operations are disabled on this server (AULES_ALLOW_WRITES=false). Tell the user they must enable it to let you modify anything on Aules.',
          );
        }
        return await def.handler(args as z.infer<z.ZodObject<S>>, ctx);
      } catch (err) {
        if (err instanceof MoodleError) {
          log.warn(`tool ${def.name} failed`, { code: err.errorcode, fn: err.fn });
          return fail(
            `Aules error [${err.errorcode}]${err.fn ? ` in ${err.fn}` : ''}: ${err.message}${err.hint ? `\nHint: ${err.hint}` : ''}`,
          );
        }
        log.error(`tool ${def.name} crashed`, { message: (err as Error).message });
        return fail(`Unexpected error: ${(err as Error).message}`);
      }
    }) as never,
  );
}

/** Moodle `warnings` arrays are easy to miss; surface them. */
export function warningsOf(r: unknown): string[] {
  const w = (r as { warnings?: Array<{ message?: string; warningcode?: string }> } | null)
    ?.warnings;
  return (w ?? []).map((x) => x.message ?? x.warningcode ?? 'warning');
}

export const courseIdField = z
  .number()
  .int()
  .positive()
  .describe('Aules course id (see aules_list_courses).');
