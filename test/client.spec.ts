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

  const expired = { exception: 'e', errorcode: 'invalidtoken', message: 'expired' };

  it('renews an expired token transparently on upload', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(json({ token: 'OLD' }))
      .mockResolvedValueOnce(json({ error: 'expired', errorcode: 'invalidtoken' }))
      .mockResolvedValueOnce(json({ token: 'NEW' }))
      .mockResolvedValueOnce(json([{ itemid: 5, filename: 'a.txt' }]));
    const c = new MoodleClient(cfg, f as unknown as typeof fetch);
    expect((await c.upload(Buffer.from('x'), 'a.txt')).itemid).toBe(5);
  });

  it('renews an expired token transparently on download', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(json({ token: 'OLD' }))
      .mockResolvedValueOnce(json({ error: 'expired', errorcode: 'invalidtoken' }))
      .mockResolvedValueOnce(json({ token: 'NEW' }))
      .mockResolvedValueOnce(new Response('data', { headers: { 'content-type': 'text/plain' } }));
    const c = new MoodleClient(cfg, f as unknown as typeof fetch);
    const r = await c.download('https://x.test/fp/webservice/pluginfile.php/1/a.txt');
    expect(r.data.toString()).toBe('data');
    expect(String(f.mock.calls[3]![0])).toContain('token=NEW');
  });

  it('logs in only once when many parallel calls hit an expired token', async () => {
    let logins = 0;
    const f = vi.fn(async (url: unknown, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('login/token.php')) return json({ token: `T${++logins}` });
      const t = (init!.body as URLSearchParams).get('wstoken');
      return t === 'T1' ? json(expired) : json({ ok: t });
    });
    const c = new MoodleClient(cfg, f as unknown as typeof fetch);
    await c.getToken(); // T1 (will be "expired" server-side)
    const rs = await Promise.all([c.call('a'), c.call('b'), c.call('c'), c.call('d')]);
    expect(rs.every((r) => (r as { ok: string }).ok === 'T2')).toBe(true);
    expect(logins).toBe(2);
  });

  it('does not loop when the password is wrong', async () => {
    const f = vi.fn().mockResolvedValue(json({ error: 'bad', errorcode: 'invalidlogin' }));
    const c = new MoodleClient(cfg, f as unknown as typeof fetch);
    await expect(c.call('x')).rejects.toMatchObject({ errorcode: 'invalidlogin' });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('retries the login after a network error', async () => {
    const f = vi
      .fn()
      .mockRejectedValueOnce(new Error('ECONNRESET'))
      .mockResolvedValueOnce(json({ token: 'T' }))
      .mockResolvedValueOnce(json({ ok: 1 }));
    const c = new MoodleClient(cfg, f as unknown as typeof fetch);
    expect(await c.call('x')).toEqual({ ok: 1 });
  });

  it('with a fixed token and no credentials, reports expiry clearly', async () => {
    const f = vi.fn().mockResolvedValue(json(expired));
    const c = new MoodleClient(
      { baseUrl: cfg.baseUrl, service: 's', token: 'FIXED' },
      f as unknown as typeof fetch,
    );
    await expect(c.call('x')).rejects.toMatchObject({ errorcode: 'invalidtoken' });
  });

  it('rejects look-alike hosts and paths outside the Aules base', async () => {
    const c = new MoodleClient(cfg, vi.fn() as unknown as typeof fetch);
    await expect(c.download('https://x.test.evil.com/fp/pluginfile.php/1/a')).rejects.toMatchObject(
      { errorcode: 'badurl' },
    );
    await expect(c.download('https://x.test/other/pluginfile.php/1/a')).rejects.toMatchObject({
      errorcode: 'badurl',
    });
  });
});
