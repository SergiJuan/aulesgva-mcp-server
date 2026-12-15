#!/usr/bin/env node
import { config as loadDotenv } from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadConfig } from './config.js';
import { MoodleClient } from './moodle/client.js';
import { createServer } from './server.js';
import { startHttp } from './http.js';
import { log, setLogLevel } from './util/log.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// .env next to the project (works no matter which cwd the MCP client launches us from), then cwd.
loadDotenv({ path: process.env.AULES_ENV_FILE ?? path.resolve(here, '..', '.env'), quiet: true });
loadDotenv({ quiet: true });

async function main() {
  const http = process.argv.includes('--http');
  const cfg = loadConfig(process.env, http ? 'http' : 'stdio');
  setLogLevel(cfg.logLevel);
  const client = new MoodleClient(cfg);
  if (http) return startHttp(client, cfg);
  const server = createServer(client, cfg);
  await server.connect(new StdioServerTransport());
  log.info('Aules MCP running on stdio');
}

main().catch((e: Error) => {
  log.error(e.message);
  process.exit(1);
});
