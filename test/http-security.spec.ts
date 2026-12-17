import { afterEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  accessLog,
  ipAllowlist,
  isValidCidrOrIp,
  normalizeIp,
  parseIpList,
  parseTrustProxy,
  rateLimit,
} from '../src/http-security.js';
import { createHttpApp } from '../src/http.js';
import { setLogLevel } from '../src/util/log.js';
import type { Config } from '../src/config.js';
import type { MoodleClient } from '../src/moodle/client.js';

describe('normalizeIp', () => {
  it('unwraps IPv4-mapped IPv6 and keeps other values', () => {
    expect(normalizeIp('::ffff:160.79.104.10')).toBe('160.79.104.10');
    expect(normalizeIp('2001:db8::1')).toBe('2001:db8::1');
    expect(normalizeIp(undefined)).toBe('');
  });
});

describe('isValidCidrOrIp / parseIpList', () => {
  it.each(['10.0.0.1', '160.79.104.0/21', '::1', '2001:db8::/32', '10.0.0.0/0'])(
    'accepts %s',
    (v) => {
      expect(isValidCidrOrIp(v)).toBe(true);
    },
  );

  it.each(['999.1.1.1', '10.0.0.0/33', '10.0.0.0/a', '10.0.0.0/8/1', '::1/129', 'example.com', ''])(
    'rejects "%s"',
    (v) => {
      expect(isValidCidrOrIp(v)).toBe(false);
    },
  );

  it('parses a comma-separated list and throws on the first bad entry', () => {
    expect(parseIpList(' 160.79.104.0/21 , 153.61.208.0/20,,')).toEqual([
      '160.79.104.0/21',
      '153.61.208.0/20',
    ]);
    expect(parseIpList(undefined)).toEqual([]);
    expect(() => parseIpList('10.0.0.1,nope')).toThrow(
      /Invalid entry in AULES_MCP_ALLOWED_IPS: "nope"/,
    );
  });
});

describe('parseTrustProxy', () => {
  it('accepts keywords, IPs and CIDR ranges', () => {
    expect(parseTrustProxy('loopback')).toBe('loopback');
    expect(parseTrustProxy(' 192.168.1.10 , 10.0.0.0/8 ')).toBe('192.168.1.10,10.0.0.0/8');
    expect(parseTrustProxy('')).toBeUndefined();
    expect(parseTrustProxy(undefined)).toBeUndefined();
  });

  it.each(['true', 'TRUE', '1', 'everyone'])('rejects "%s"', (v) => {
    expect(() => parseTrustProxy(v)).toThrow(/not "true"/);
  });
});

/** An app whose client IP is forced, so the middleware can be tested without real peers. */
async function withIp(ip: string | undefined, entries: string[]) {
  const app = express();
  app.use((req, _res, next) => {
    Object.defineProperty(req, 'ip', { value: ip });
    next();
  });
  app.use(ipAllowlist(entries));
  app.get('/', (_req, res) => void res.json({ ok: true }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${port}/`);
  server.close();
  return res.status;
}

describe('ipAllowlist', () => {
  const entries = ['160.79.104.0/21', '10.0.0.7', '2001:db8::/32'];

  it.each(['160.79.104.0', '160.79.111.255', '10.0.0.7', '2001:db8::5', '::ffff:160.79.104.9'])(
    'allows %s',
    async (ip) => {
      expect(await withIp(ip, entries)).toBe(200);
    },
  );

  it.each(['160.79.112.1', '160.79.103.255', '10.0.0.8', '2001:db9::1', 'not-an-ip', undefined])(
    'rejects %s with 403',
    async (ip) => {
      expect(await withIp(ip, entries)).toBe(403);
    },
  );

  it('always allows loopback (local health checks)', async () => {
    expect(await withIp('127.0.0.1', entries)).toBe(200);
    expect(await withIp('::1', entries)).toBe(200);
  });
});

describe('IP allowlist through the HTTP app', () => {
  const cfg = {
    baseUrl: 'x',
    service: 's',
    timezone: 'UTC',
    allowWrites: false,
    allowLocalFiles: false,
    hideGeneralSection: true,
    downloadDir: '/tmp',
    maxInlineBytes: 1,
    host: '127.0.0.1',
    port: 0,
    logLevel: 'silent',
    allowQueryToken: false,
    allowedHosts: [],
    allowedIps: ['160.79.104.0/21'],
    trustProxy: 'loopback',
    rateLimitPerMinute: 120,
  } as Config;

  const status = (port: number, forwardedFor?: string, path = '/health') =>
    new Promise<number>((resolve, reject) => {
      const headers: Record<string, string> = forwardedFor
        ? { 'x-forwarded-for': forwardedFor }
        : {};
      const req = http.request({ host: '127.0.0.1', port, path, headers }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on('error', reject);
      req.end();
    });

  it('uses the client IP from the trusted proxy header', async () => {
    const server = createHttpApp({} as MoodleClient, cfg).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const { port } = server.address() as AddressInfo;
    expect(await status(port, '160.79.104.20')).toBe(200);
    expect(await status(port, '203.0.113.9')).toBe(403);
    // A client cannot pose as an allowed IP by appending to the header: the proxy-side entry wins.
    expect(await status(port, '160.79.104.20, 203.0.113.9')).toBe(403);
    // No header: the peer itself is loopback (health check).
    expect(await status(port)).toBe(200);
    server.close();
  });

  it('serves the public icons, robots.txt and landing page to any IP, but nothing else', async () => {
    const server = createHttpApp({} as MoodleClient, cfg).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const { port } = server.address() as AddressInfo;
    // Google's favicon service is not one of the allowed client IPs.
    const google = '203.0.113.9';
    for (const icon of ['/favicon.ico', '/icon.png', '/icon-512.png', '/apple-touch-icon.png']) {
      expect(await status(port, google, icon)).toBe(200);
    }
    // Google also reads robots.txt and the home page (which links the icon).
    for (const path of ['/robots.txt', '/']) {
      expect(await status(port, google, path)).toBe(200);
    }
    for (const path of ['/health', '/mcp']) {
      expect(await status(port, google, path)).toBe(403);
    }
    server.close();
  });
});

describe('rateLimit', () => {
  /** App whose client IP comes from the x-test-ip header and whose clock is controllable. */
  async function start(limit: number, clock: { t: number }, maxClients?: number) {
    const app = express();
    app.use((req, _res, next) => {
      Object.defineProperty(req, 'ip', { value: req.header('x-test-ip') });
      next();
    });
    app.use(rateLimit(limit, () => clock.t, maxClients));
    app.get('/', (_req, res) => void res.json({ ok: true }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const { port } = server.address() as AddressInfo;
    const hit = (ip: string) =>
      fetch(`http://127.0.0.1:${port}/`, { headers: { 'x-test-ip': ip } });
    return { hit, close: () => server.close() };
  }

  it('allows up to the limit per IP per minute, then returns 429 with Retry-After', async () => {
    const clock = { t: 1_000_000 };
    const { hit, close } = await start(2, clock);
    expect((await hit('1.1.1.1')).status).toBe(200);
    expect((await hit('1.1.1.1')).status).toBe(200);
    const limited = await hit('1.1.1.1');
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('60');
    expect(await limited.json()).toEqual({
      jsonrpc: '2.0',
      error: { code: -32001, message: 'Too many requests' },
      id: null,
    });
    // Another client is unaffected.
    expect((await hit('2.2.2.2')).status).toBe(200);

    clock.t += 59_999;
    const late = await hit('1.1.1.1');
    expect(late.status).toBe(429);
    expect(late.headers.get('retry-after')).toBe('1');

    clock.t += 1; // the window has passed
    expect((await hit('1.1.1.1')).status).toBe(200);
    close();
  });

  it('forgets everyone when too many distinct clients are tracked', async () => {
    const { hit, close } = await start(1, { t: 0 }, 2);
    expect((await hit('1.1.1.1')).status).toBe(200);
    expect((await hit('1.1.1.1')).status).toBe(429);
    expect((await hit('2.2.2.2')).status).toBe(200);
    expect((await hit('3.3.3.3')).status).toBe(200); // bound reached: tracking resets
    expect((await hit('1.1.1.1')).status).toBe(200);
    close();
  });
});

describe('accessLog', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setLogLevel('info');
  });

  /** Runs one request through an app with accessLog and returns what was written to stderr. */
  async function logged(level: 'info' | 'debug', path: string, init: RequestInit = {}) {
    setLogLevel(level);
    const lines: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      lines.push(String(chunk));
      return true;
    });
    const app = express();
    app.use(accessLog());
    app.use(express.json());
    app.all('*splat', (_req, res) => void res.json({ ok: true }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const { port } = server.address() as AddressInfo;
    await fetch(`http://127.0.0.1:${port}${path}`, init);
    server.close();
    return lines.join('');
  }

  it('logs ip, path, status, rpc method and tool, but no token, query or arguments', async () => {
    const out = await logged('info', '/mcp?token=SECRET-QUERY-TOKEN', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer SECRET-HEADER-TOKEN' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'aules_whoami', arguments: { secret: 'COURSE-DATA' } },
      }),
    });
    expect(out).toContain('http request');
    expect(out).toContain('"path":"/mcp"');
    expect(out).toContain('"status":200');
    expect(out).toContain('"rpc":"tools/call"');
    expect(out).toContain('"tool":"aules_whoami"');
    expect(out).not.toMatch(/SECRET|COURSE-DATA|token=/);
  });

  it('logs requests without a JSON-RPC body and keeps /health out of the info log', async () => {
    expect(await logged('info', '/')).toContain('"path":"/"');
    expect(await logged('info', '/health')).toBe('');
    expect(await logged('debug', '/health')).toContain('"path":"/health"');
  });

  it('truncates very long method and tool names', async () => {
    const out = await logged('info', '/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method: 'm'.repeat(500) }),
    });
    expect(out).toContain(`"rpc":"${'m'.repeat(100)}"`);
    expect(out).not.toContain('m'.repeat(101));
  });
});
