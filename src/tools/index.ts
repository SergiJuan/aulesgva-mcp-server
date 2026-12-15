import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Ctx } from './kit.js';
import * as account from './account.js';
import * as courses from './courses.js';
import * as assignments from './assignments.js';
import * as quizzes from './quizzes.js';
import * as grades from './grades.js';
import * as forums from './forums.js';
import * as messages from './messages.js';
import * as files from './files.js';
import * as calendar from './calendar.js';

export function registerAllTools(server: McpServer, ctx: Ctx): void {
  for (const m of [
    account,
    courses,
    assignments,
    quizzes,
    grades,
    forums,
    messages,
    files,
    calendar,
  ])
    m.register(server, ctx);
}
