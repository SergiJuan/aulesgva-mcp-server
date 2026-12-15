import { BlockList, isIP } from 'node:net';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { log } from './util/log.js';

const jsonRpcError = (res: Response, status: number, message: string): void => {
  res.status(status).json({ jsonrpc: '2.0', error: { code: -32001, message }, id: null });
};

/** Unwraps IPv4-mapped IPv6 addresses (::ffff:1.2.3.4 -> 1.2.3.4). */
export function normalizeIp(ip: string | undefined): string {
  if (ip === undefined) return '';
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  return mapped?.[1] ?? ip;
}

/** True for a plain IPv4/IPv6 address or a CIDR range such as 160.79.104.0/21. */
export function isValidCidrOrIp(entry: string): boolean {
  const parts = entry.split('/');
  const family = isIP(parts[0] ?? '');
  if (family === 0 || parts.length > 2) return false;
  if (parts.length === 1) return true;
  const prefix = parts[1] ?? '';
  return /^\d{1,3}$/.test(prefix) && Number(prefix) <= (family === 4 ? 32 : 128);
}

const csv = (raw: string | undefined): string[] =>
  (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

/** Comma-separated IPs or CIDR ranges; throws on the first invalid entry. */
export function parseIpList(raw: string | undefined): string[] {
  const entries = csv(raw);
  const bad = entries.find((e) => !isValidCidrOrIp(e));
  if (bad !== undefined) {
    throw new Error(
      `Invalid entry in AULES_MCP_ALLOWED_IPS: "${bad}" (use an IP or a CIDR range).`,
    );
  }
  return entries;
}

const PROXY_KEYWORDS = new Set(['loopback', 'linklocal', 'uniquelocal']);

/**
 * Value for Express' `trust proxy`: a keyword, IPs or CIDR ranges of the reverse proxy.
 * "true" and hop counts are refused: they would trust a client-supplied X-Forwarded-For.
 */
export function parseTrustProxy(raw: string | undefined): string | undefined {
  const entries = csv(raw);
  if (entries.length === 0) return undefined;
  const bad = entries.find((e) => !PROXY_KEYWORDS.has(e.toLowerCase()) && !isValidCidrOrIp(e));
  if (bad !== undefined) {
    throw new Error(
      `Invalid AULES_MCP_TRUST_PROXY entry "${bad}": use loopback or the IP/CIDR of your reverse proxy (not "true").`,
    );
  }
  return entries.join(',');
}

/**
 * Only clients whose IP (as seen by Express, honouring `trust proxy`) is listed may connect.
 * Loopback is always allowed so the container health check keeps working; with a correct
 * `trust proxy` it cannot be spoofed through X-Forwarded-For.
 */
export function ipAllowlist(entries: string[]): RequestHandler {
  const list = new BlockList();
  list.addSubnet('127.0.0.0', 8, 'ipv4');
  list.addAddress('::1', 'ipv6');
  for (const entry of entries) {
    const [address = '', prefix] = entry.split('/');
    const type = isIP(address) === 6 ? 'ipv6' : 'ipv4';
    if (prefix === undefined) list.addAddress(address, type);
    else list.addSubnet(address, Number(prefix), type);
  }
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = normalizeIp(req.ip);
    const family = isIP(ip);
    if (family !== 0 && list.check(ip, family === 6 ? 'ipv6' : 'ipv4')) return next();
    log.warn('rejected request from non-allowlisted IP', { ip });
    jsonRpcError(res, 403, 'Forbidden');
  };
}

const WINDOW_MS = 60_000;
/** Bound on tracked clients so a flood of spoofed sources cannot grow memory. */
const MAX_TRACKED_CLIENTS = 10_000;

/** At most `limitPerMinute` requests per client IP per minute; the rest get 429 with Retry-After. */
export function rateLimit(
  limitPerMinute: number,
  now: () => number = Date.now,
  maxClients: number = MAX_TRACKED_CLIENTS,
): RequestHandler {
  const clients = new Map<string, { count: number; windowStart: number }>();
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = normalizeIp(req.ip);
    const time = now();
    let entry = clients.get(ip);
    if (entry === undefined || time - entry.windowStart >= WINDOW_MS) {
      if (entry === undefined && clients.size >= maxClients) clients.clear();
      entry = { count: 0, windowStart: time };
      clients.set(ip, entry);
    }
    entry.count += 1;
    if (entry.count <= limitPerMinute) return next();
    const retryAfter = Math.max(1, Math.ceil((entry.windowStart + WINDOW_MS - time) / 1000));
    log.warn('rate limit exceeded', { ip });
    res.set('Retry-After', String(retryAfter));
    jsonRpcError(res, 429, 'Too many requests');
  };
}

interface RpcBody {
  method?: unknown;
  params?: { name?: unknown };
}

const short = (v: unknown): string | undefined =>
  typeof v === 'string' ? v.slice(0, 100) : undefined;

/**
 * One log line per request: client IP, method, path, status, duration and the MCP method/tool.
 * Never logs the query string, headers or request arguments, so tokens and course data stay out.
 * The Docker health check (/health) is logged at debug level only.
 */
export function accessLog(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const start = Date.now();
    res.on('finish', () => {
      const body = (req.body ?? {}) as RpcBody;
      const fields = {
        ip: normalizeIp(req.ip),
        method: req.method,
        path: req.path,
        status: res.statusCode,
        ms: Date.now() - start,
        rpc: short(body.method),
        tool: short(body.params?.name),
      };
      if (req.path === '/health') log.debug('http request', fields);
      else log.info('http request', fields);
    });
    next();
  };
}

/** Conservative response headers; responses are never cached unless a route opts in (static icons do). */
export function securityHeaders(): RequestHandler {
  return (_req: Request, res: Response, next: NextFunction): void => {
    res.set({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
    });
    next();
  };
}
