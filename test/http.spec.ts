import { describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { createHttpApp, safeEqual } from '../src/http.js';
import type { Config } from '../src/config.js';
import type { MoodleClient } from '../src/moodle/client.js';

const cfg = {
  baseUrl: 'x',
  service: 's',
  timezone: 'UTC',
  allowWrites: false,
  allowLocalFiles: false,
  downloadDir: '/tmp',
  maxInlineBytes: 1,
  host: '127.0.0.1',
  port: 0,
  logLevel: 'silent',
  authToken: 'secret-token',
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
});
