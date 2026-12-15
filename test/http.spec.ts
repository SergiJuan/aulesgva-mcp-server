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
});
