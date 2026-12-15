import { flattenParams, type Param } from './params.js';
import { MoodleError } from './errors.js';
import { Semaphore } from '../util/semaphore.js';
import { log } from '../util/log.js';
import type { Config } from '../config.js';

type Fetch = typeof fetch;

export interface UploadedFile {
  component: string;
  contextid: number;
  userid: string;
  filearea: string;
  filename: string;
  filepath: string;
  itemid: number;
  license: string;
  author: string;
  source: string;
}

export interface Downloaded {
  data: Buffer;
  contentType: string;
}

const AUTH_ERRORS = new Set(['invalidtoken', 'expiredtoken', 'requireloginerror']);

/**
 * Thin client over Moodle's mobile web service (REST + JSON).
 * Handles token acquisition/refresh, PHP-style param encoding, error mapping,
 * file upload (draft area) and token-authenticated file download.
 */
export class MoodleClient {
  private token?: string;
  private loginInFlight?: Promise<string>;
  private readonly limiter = new Semaphore(4);
  private cachedUserId?: number;

  constructor(
    private readonly cfg: Pick<Config, 'baseUrl' | 'user' | 'password' | 'token' | 'service'>,
    private readonly fetchImpl: Fetch = fetch,
  ) {
    this.token = cfg.token;
  }

  get baseUrl(): string {
    return this.cfg.baseUrl;
  }

  /** Obtain (and cache) a web service token. */
  async getToken(force = false): Promise<string> {
    if (this.token && !force) return this.token;
    if (!this.cfg.user || !this.cfg.password) {
      throw new MoodleError(
        'Token rejected and no user/password configured to refresh it.',
        'invalidtoken',
      );
    }
    this.loginInFlight ??= this.login().finally(() => (this.loginInFlight = undefined));
    return this.loginInFlight;
  }

  private async login(): Promise<string> {
    log.debug('requesting web service token');
    const res = await this.fetchImpl(`${this.cfg.baseUrl}/login/token.php`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        username: this.cfg.user ?? '',
        password: this.cfg.password ?? '',
        service: this.cfg.service,
      }),
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await res.json()) as { token?: string; error?: string; errorcode?: string };
    if (!body.token)
      throw new MoodleError(body.error ?? 'Login failed', body.errorcode ?? 'invalidlogin');
    this.token = body.token;
    return body.token;
  }

  /** Call a Moodle web service function. */
  async call<T = unknown>(
    wsfunction: string,
    params: Record<string, Param> = {},
    retried = false,
  ): Promise<T> {
    const token = await this.getToken();
    const body = new URLSearchParams([
      ['wstoken', token],
      ['wsfunction', wsfunction],
      ['moodlewsrestformat', 'json'],
      ...flattenParams(params),
    ]);
    const res = await this.limiter.run(() =>
      this.fetchImpl(`${this.cfg.baseUrl}/webservice/rest/server.php`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(60_000),
      }),
    );
    if (!res.ok)
      throw new MoodleError(
        `HTTP ${res.status} calling ${wsfunction}`,
        `http_${res.status}`,
        wsfunction,
      );
    const json = (await res.json()) as unknown;
    if (json && typeof json === 'object' && !Array.isArray(json) && 'exception' in json) {
      const e = json as { errorcode?: string; message?: string };
      const code = e.errorcode ?? 'unknown';
      if (!retried && AUTH_ERRORS.has(code) && this.cfg.user && this.cfg.password) {
        await this.getToken(true);
        return this.call<T>(wsfunction, params, true);
      }
      throw new MoodleError(e.message ?? 'Moodle error', code, wsfunction);
    }
    return json as T;
  }

  /** Current user id (cached); needed by many functions. */
  async userId(): Promise<number> {
    if (this.cachedUserId) return this.cachedUserId;
    const info = await this.call<{ userid: number }>('core_webservice_get_site_info');
    this.cachedUserId = info.userid;
    return info.userid;
  }

  /** Upload a file into a (new or existing) draft area. Returns the draft itemid. */
  async upload(data: Buffer, filename: string, itemid = 0): Promise<UploadedFile> {
    const token = await this.getToken();
    const form = new FormData();
    form.set('token', token);
    form.set('filearea', 'draft');
    form.set('itemid', String(itemid));
    form.set('filepath', '/');
    form.set('file_1', new Blob([new Uint8Array(data)]), filename);
    const res = await this.fetchImpl(`${this.cfg.baseUrl}/webservice/upload.php`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(300_000),
    });
    const json = (await res.json()) as UploadedFile[] | { error?: string; errorcode?: string };
    if (!Array.isArray(json))
      throw new MoodleError(json.error ?? 'Upload failed', json.errorcode ?? 'uploadfailed');
    const first = json[0];
    if (!first) throw new MoodleError('Upload returned no file', 'uploadfailed');
    return first;
  }

  /** Download a Moodle file URL (as returned in fileurl fields) using the web service token. */
  async download(fileurl: string): Promise<Downloaded> {
    const token = await this.getToken();
    const url = new URL(fileurl);
    if (!fileurl.startsWith(this.cfg.baseUrl)) {
      throw new MoodleError('Refusing to send the token to a host other than Aules.', 'badurl');
    }
    url.pathname = url.pathname
      .replace('/pluginfile.php', '/webservice/pluginfile.php')
      .replace('/webservice/webservice/', '/webservice/');
    url.searchParams.set('token', token);
    const res = await this.limiter.run(() =>
      this.fetchImpl(url, { signal: AbortSignal.timeout(300_000), redirect: 'follow' }),
    );
    if (!res.ok) throw new MoodleError(`HTTP ${res.status} downloading file`, `http_${res.status}`);
    const contentType = res.headers.get('content-type') ?? 'application/octet-stream';
    if (contentType.includes('application/json')) {
      const j = (await res.json()) as { error?: string; errorcode?: string };
      throw new MoodleError(j.error ?? 'Download refused', j.errorcode ?? 'downloadfailed');
    }
    return { data: Buffer.from(await res.arrayBuffer()), contentType };
  }
}
