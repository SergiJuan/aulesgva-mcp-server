import { describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { assertHttpSecurity, createHttpApp, safeEqual } from '../src/http.js';
import { parseHostList, type Config } from '../src/config.js';
import type { MoodleClient } from '../src/moodle/client.js';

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
  authToken: 'secret-token',
  allowQueryToken: false,
  allowedHosts: [],
  allowedIps: [],
  rateLimitPerMinute: 120,
} as Config;

describe('http transport', () => {
  it('safeEqual compares in constant time and rejects mismatches', () => {
    expect(safeEqual('a', 'a')).toBe(true);
    expect(safeEqual('a', 'b')).toBe(false);
    expect(safeEqual('a', 'ab')).toBe(false);
  });

  it('requires the bearer token and serves tools/list', async () => {
    const server = createHttpApp({} as MoodleClient, cfg).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const { port } = server.address() as AddressInfo;
    const url = `http://127.0.0.1:${port}`;
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    const h = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
    expect((await fetch(`${url}/health`)).status).toBe(200);
    expect((await fetch(`${url}/mcp`, { method: 'POST', headers: h, body })).status).toBe(401);
    expect(
      (
        await fetch(`${url}/mcp`, {
          method: 'POST',
          headers: { ...h, authorization: 'Bearer nope' },
          body,
        })
      ).status,
    ).toBe(401);
    const ok = await fetch(`${url}/mcp`, {
      method: 'POST',
      headers: { ...h, authorization: 'Bearer secret-token' },
      body,
    });
    expect(ok.status).toBe(200);
    const j = (await ok.json()) as { result: { tools: unknown[] } };
    expect(j.result.tools.length).toBeGreaterThan(30);
    server.close();
  });

  it('serves the icon, favicon and landing page without auth', async () => {
    const server = createHttpApp({} as MoodleClient, cfg).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const { port } = server.address() as AddressInfo;
    const url = `http://127.0.0.1:${port}`;
    for (const [path, type] of [
      ['/favicon.ico', 'image/x-icon'],
      ['/icon.png', 'image/png'],
      ['/apple-touch-icon.png', 'image/png'],
      ['/', 'text/html'],
    ] as const) {
      const r = await fetch(url + path);
      expect(r.status).toBe(200);
      expect(r.headers.get('content-type')).toContain(type);
    }
    server.close();
  });

  it('authenticates before reading the request body', async () => {
    const server = createHttpApp({} as MoodleClient, cfg).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const { port } = server.address() as AddressInfo;
    const url = `http://127.0.0.1:${port}/mcp`;
    const h = { 'content-type': 'application/json' };
    // Unauthenticated: rejected without the (invalid) body ever being parsed.
    expect((await fetch(url, { method: 'POST', headers: h, body: '{not json' })).status).toBe(401);
    // Authenticated: the body is parsed, so invalid JSON is a client error.
    const bad = await fetch(url, {
      method: 'POST',
      headers: { ...h, authorization: 'Bearer secret-token' },
      body: '{not json',
    });
    expect(bad.status).toBe(400);
    server.close();
  });

  it('ignores ?token= unless explicitly enabled', async () => {
    const h = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    for (const [allowQueryToken, expected] of [
      [false, 401],
      [true, 200],
    ] as const) {
      const server = createHttpApp({} as MoodleClient, { ...cfg, allowQueryToken }).listen(
        0,
        '127.0.0.1',
      );
      await new Promise((r) => server.once('listening', r));
      const { port } = server.address() as AddressInfo;
      const res = await fetch(`http://127.0.0.1:${port}/mcp?token=secret-token`, {
        method: 'POST',
        headers: h,
        body,
      });
      expect(res.status).toBe(expected);
      server.close();
    }
  });
});

describe('assertHttpSecurity', () => {
  const long = 'x'.repeat(32);

  it('rejects tokens shorter than 32 characters', () => {
    expect(() => assertHttpSecurity({ ...cfg, authToken: 'x'.repeat(31) })).toThrow(/at least 32/);
    expect(() => assertHttpSecurity({ ...cfg, authToken: long })).not.toThrow();
  });

  it('refuses a non-loopback host without a token, but allows loopback without one', () => {
    expect(() => assertHttpSecurity({ ...cfg, authToken: undefined, host: '0.0.0.0' })).toThrow(
      /without AULES_MCP_AUTH_TOKEN/,
    );
    expect(() => assertHttpSecurity({ ...cfg, authToken: undefined })).not.toThrow();
    expect(() => assertHttpSecurity({ ...cfg, authToken: long, host: '0.0.0.0' })).not.toThrow();
  });
});

describe('Host header allowlist', () => {
  const status = (port: number, host: string) =>
    new Promise<number>((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port, path: '/health', headers: { host } },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
      req.end();
    });

  it('accepts only the configured hosts (and loopback) when a list is set', async () => {
    const app = createHttpApp({} as MoodleClient, { ...cfg, allowedHosts: ['aules.example.com'] });
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const { port } = server.address() as AddressInfo;
    expect(await status(port, 'aules.example.com')).toBe(200);
    expect(await status(port, 'AULES.example.com:443')).toBe(200);
    expect(await status(port, `127.0.0.1:${port}`)).toBe(200);
    expect(await status(port, 'localhost')).toBe(200);
    expect(await status(port, 'evil.example.net')).toBe(403);
    expect(await status(port, 'aules.example.com.evil.net')).toBe(403);
    server.close();
  });

  it('does not check the Host header when no list is set', async () => {
    const server = createHttpApp({} as MoodleClient, cfg).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const { port } = server.address() as AddressInfo;
    expect(await status(port, 'anything.example.net')).toBe(200);
    server.close();
  });
});

describe('parseHostList', () => {
  it('splits, trims and lowercases hostnames', () => {
    expect(parseHostList(' Aules.Example.com , [::1],localhost ')).toEqual([
      'aules.example.com',
      '[::1]',
      'localhost',
    ]);
    expect(parseHostList(undefined)).toEqual([]);
    expect(parseHostList(' , ')).toEqual([]);
  });

  it.each([
    'https://aules.example.com',
    'aules.example.com/mcp',
    'aules.example.com:3000',
    '-bad.com',
  ])('rejects %s', (entry) => {
    expect(() => parseHostList(entry)).toThrow(/Invalid entry in AULES_MCP_ALLOWED_HOSTS/);
  });
});

describe('response headers', () => {
  it('sends hardening headers, no-store by default, and keeps icons cacheable', async () => {
    const server = createHttpApp({} as MoodleClient, cfg).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const { port } = server.address() as AddressInfo;
    const url = `http://127.0.0.1:${port}`;
    const health = await fetch(`${url}/health`);
    expect(health.headers.get('cache-control')).toBe('no-store');
    expect(health.headers.get('x-content-type-options')).toBe('nosniff');
    expect(health.headers.get('x-frame-options')).toBe('DENY');
    expect(health.headers.get('referrer-policy')).toBe('no-referrer');
    expect(health.headers.get('x-powered-by')).toBeNull();
    const denied = await fetch(`${url}/mcp`, { method: 'POST' });
    expect(denied.status).toBe(401);
    expect(denied.headers.get('cache-control')).toBe('no-store');
    const icon = await fetch(`${url}/icon.png`);
    expect(icon.headers.get('cache-control')).toContain('max-age=86400');
    server.close();
  });
});
