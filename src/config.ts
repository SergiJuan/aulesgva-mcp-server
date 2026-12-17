import { z } from 'zod';
import { homedir } from 'node:os';
import path from 'node:path';
import { parseIpList, parseTrustProxy } from './http-security.js';

const bool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) =>
      v === undefined || v === '' ? def : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase()),
    );

const schema = z.object({
  AULES_BASE_URL: z.string().url().default('https://aules.edu.gva.es/fp'),
  AULES_USER: z.string().optional(),
  AULES_PASSWORD: z.string().optional(),
  AULES_TOKEN: z.string().optional(),
  AULES_SERVICE: z.string().default('moodle_mobile_app'),
  AULES_TIMEZONE: z.string().default('Europe/Madrid'),
  AULES_ALLOW_WRITES: bool(false),
  AULES_HIDE_GENERAL_SECTION: bool(true),
  AULES_ALLOW_LOCAL_FILES: z.string().optional(),
  AULES_DOWNLOAD_DIR: z.string().default('~/aules-downloads'),
  AULES_MAX_INLINE_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(5 * 1024 * 1024),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  AULES_MCP_AUTH_TOKEN: z.string().optional(),
  AULES_MCP_ALLOW_QUERY_TOKEN: bool(false),
  AULES_MCP_ALLOWED_HOSTS: z.string().optional(),
  AULES_MCP_ALLOWED_IPS: z.string().optional(),
  AULES_MCP_TRUST_PROXY: z.string().optional(),
  AULES_MCP_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(10_000).default(120),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
});

export interface Config {
  baseUrl: string;
  user?: string;
  password?: string;
  token?: string;
  service: string;
  timezone: string;
  allowWrites: boolean;
  /** Hide the "General" section (section 0) of every course, and everything in it, from all tools. */
  hideGeneralSection: boolean;
  allowLocalFiles: boolean;
  downloadDir: string;
  maxInlineBytes: number;
  host: string;
  port: number;
  authToken?: string;
  /** Accept the bearer token as a `?token=` query parameter (ends up in proxy logs; off by default). */
  allowQueryToken: boolean;
  /** Host header names accepted by the HTTP server (DNS rebinding protection). Empty = no check. */
  allowedHosts: string[];
  /** Client IPs/CIDR ranges allowed to connect (e.g. Anthropic's outbound ranges). Empty = no filter. */
  allowedIps: string[];
  /** Express `trust proxy` value (e.g. `loopback` or the reverse proxy's IP) so the real client IP is used. */
  trustProxy?: string;
  /** Maximum HTTP requests per client IP per minute. */
  rateLimitPerMinute: number;
  logLevel: 'debug' | 'info' | 'warn' | 'error' | 'silent';
}

const truthy = (v: string | undefined, def: boolean) =>
  v === undefined || v === '' ? def : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());

/** Comma-separated hostnames (no scheme, path or port), lowercased. */
export function parseHostList(raw: string | undefined): string[] {
  const hosts = (raw ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  for (const h of hosts) {
    if (!/^(\[[0-9a-f:]+\]|[a-z0-9]([a-z0-9.-]*[a-z0-9])?)$/.test(h)) {
      throw new Error(
        `Invalid entry in AULES_MCP_ALLOWED_HOSTS: "${h}" (use bare hostnames such as aules.example.com).`,
      );
    }
  }
  return hosts;
}

export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  mode: 'stdio' | 'http' = 'stdio',
): Config {
  const e = schema.parse(env);
  const baseUrl = e.AULES_BASE_URL.replace(/\/+$/, '');
  if (!e.AULES_TOKEN && !(e.AULES_USER && e.AULES_PASSWORD)) {
    throw new Error('Missing credentials: set AULES_USER and AULES_PASSWORD (or AULES_TOKEN).');
  }
  const dl = e.AULES_DOWNLOAD_DIR.startsWith('~')
    ? path.join(homedir(), e.AULES_DOWNLOAD_DIR.slice(1))
    : e.AULES_DOWNLOAD_DIR;
  return {
    baseUrl,
    user: e.AULES_USER,
    password: e.AULES_PASSWORD,
    token: e.AULES_TOKEN,
    service: e.AULES_SERVICE,
    timezone: e.AULES_TIMEZONE,
    allowWrites: e.AULES_ALLOW_WRITES,
    hideGeneralSection: e.AULES_HIDE_GENERAL_SECTION,
    allowLocalFiles: truthy(e.AULES_ALLOW_LOCAL_FILES, mode === 'stdio'),
    downloadDir: path.resolve(dl),
    maxInlineBytes: e.AULES_MAX_INLINE_BYTES,
    host: e.HOST,
    port: e.PORT,
    authToken: e.AULES_MCP_AUTH_TOKEN || undefined,
    allowQueryToken: e.AULES_MCP_ALLOW_QUERY_TOKEN,
    allowedHosts: parseHostList(e.AULES_MCP_ALLOWED_HOSTS),
    allowedIps: parseIpList(e.AULES_MCP_ALLOWED_IPS),
    trustProxy: parseTrustProxy(e.AULES_MCP_TRUST_PROXY),
    rateLimitPerMinute: e.AULES_MCP_RATE_LIMIT_PER_MINUTE,
    logLevel: e.LOG_LEVEL,
  };
}
