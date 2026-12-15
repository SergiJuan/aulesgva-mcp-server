// All logs go to stderr: stdout is reserved for the MCP protocol in stdio mode.
const levels = { debug: 10, info: 20, warn: 30, error: 40, silent: 99 } as const;
type Level = keyof typeof levels;
let current: Level = 'info';
export const setLogLevel = (l: Level) => (current = l);
const emit = (l: Exclude<Level, 'silent'>, msg: string, extra?: unknown) => {
  if (levels[l] < levels[current]) return;
  process.stderr.write(
    `${new Date().toISOString()} ${l.toUpperCase()} ${msg}${extra ? ' ' + JSON.stringify(extra) : ''}\n`,
  );
};
export const log = {
  debug: (m: string, x?: unknown) => emit('debug', m, x),
  info: (m: string, x?: unknown) => emit('info', m, x),
  warn: (m: string, x?: unknown) => emit('warn', m, x),
  error: (m: string, x?: unknown) => emit('error', m, x),
};
