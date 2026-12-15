import { describe, expect, it, vi } from 'vitest';
import { MoodleClient } from '../src/moodle/client.js';
import { MoodleError } from '../src/moodle/errors.js';

const cfg = {
  baseUrl: 'https://x.test/fp',
  user: 'u',
  password: 'p',
  service: 'moodle_mobile_app',
};
const json = (b: unknown) =>
  new Response(JSON.stringify(b), { headers: { 'content-type': 'application/json' } });

describe('MoodleClient', () => {
  it('logs in once, then calls the function with the token', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(json({ token: 'T1' }))
      .mockResolvedValueOnce(json({ ok: 1 }));
    const c = new MoodleClient(cfg, f as unknown as typeof fetch);
    expect(await c.call('core_x', { a: [1] })).toEqual({ ok: 1 });
    const body = (f.mock.calls[1]![1] as RequestInit).body as URLSearchParams;
    expect(body.get('wstoken')).toBe('T1');
    expect(body.get('wsfunction')).toBe('core_x');
    expect(body.get('a[0]')).toBe('1');
  });

  it('refreshes the token once on invalidtoken', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(json({ token: 'T1' }))
      .mockResolvedValueOnce(json({ exception: 'e', errorcode: 'invalidtoken', message: 'bad' }))
      .mockResolvedValueOnce(json({ token: 'T2' }))
      .mockResolvedValueOnce(json([1]));
    const c = new MoodleClient(cfg, f as unknown as typeof fetch);
    expect(await c.call('core_x')).toEqual([1]);
  });

  it('throws MoodleError with the errorcode', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(json({ token: 'T' }))
      .mockResolvedValueOnce(json({ exception: 'e', errorcode: 'nopermissions', message: 'no' }));
    const c = new MoodleClient(cfg, f as unknown as typeof fetch);
    await expect(c.call('core_x')).rejects.toMatchObject({
      errorcode: 'nopermissions',
    } satisfies Partial<MoodleError>);
  });

  it('refuses to send the token to foreign hosts', async () => {
    const f = vi.fn().mockResolvedValueOnce(json({ token: 'T' }));
    const c = new MoodleClient(cfg, f as unknown as typeof fetch);
    await expect(c.download('https://evil.test/pluginfile.php/1/a')).rejects.toMatchObject({
      errorcode: 'badurl',
    });
  });
});
