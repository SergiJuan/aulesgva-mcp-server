import { flattenParams, type Param } from './params.js';
import { MoodleError } from './errors.js';
import { Semaphore, mapLimit } from '../util/semaphore.js';
import {
  collectBlocked,
  emptyBlocked,
  isBlockedFileUrl,
  paramsTouchBlocked,
  pruneBlocked,
  stripGeneralSection,
  type Blocked,
} from './general-filter.js';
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

/** Functions that never return course modules (and are needed to build the block list itself). */
const NO_MODULE_DATA = new Set([
  'core_webservice_get_site_info',
  'core_course_get_enrolled_courses_by_timeline_classification',
  'core_enrol_get_users_courses',
]);
const BLOCKED_TTL_MS = 5 * 60_000;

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
  private blocked: Blocked = emptyBlocked();
  private blockedAt = 0;
  private blockedInFlight?: Promise<void>;

  constructor(
    private readonly cfg: Pick<Config, 'baseUrl' | 'user' | 'password' | 'token' | 'service'> &
      Partial<Pick<Config, 'hideGeneralSection'>>,
    private readonly fetchImpl: Fetch = fetch,
  ) {
    this.token = cfg.token;
  }

  get baseUrl(): string {
    return this.cfg.baseUrl;
  }

  /** Obtain (and cache) a web service token. */
  async getToken(): Promise<string> {
    if (this.token) return this.token;
    return this.relogin();
  }

  private canRelogin(): boolean {
    return !!(this.cfg.user && this.cfg.password);
  }

  /** Log in again (deduplicated across concurrent callers). */
  private relogin(): Promise<string> {
    if (!this.canRelogin()) {
      return Promise.reject(
        new MoodleError(
          'The token is no longer valid and no user/password is configured to renew it.',
          'invalidtoken',
        ),
      );
    }
    this.loginInFlight ??= this.login().finally(() => (this.loginInFlight = undefined));
    return this.loginInFlight;
  }

  private async login(): Promise<string> {
    log.debug('requesting web service token');
    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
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
        if (res.status >= 500) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as { token?: string; error?: string; errorcode?: string };
        if (!body.token) {
          // Wrong credentials are final: never hammer the login endpoint (could lock the account).
          throw new MoodleError(
            `Aules rejected the login: ${body.error ?? 'unknown error'}. Check AULES_USER / AULES_PASSWORD.`,
            body.errorcode ?? 'invalidlogin',
          );
        }
        this.token = body.token;
        return body.token;
      } catch (e) {
        if (e instanceof MoodleError) throw e;
        lastErr = e; // network hiccup / 5xx: wait and retry
        await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
      }
    }
    throw new MoodleError(
      `Could not reach Aules to log in: ${(lastErr as Error).message}`,
      'network',
    );
  }

  /**
   * Run `op` with the current token. If Aules says the token is invalid/expired, transparently
   * log in again (once) and retry — the caller never sees the expiry.
   */
  private async authed<T>(op: (token: string) => Promise<T>): Promise<T> {
    const used = await this.getToken();
    try {
      return await op(used);
    } catch (e) {
      if (!(e instanceof MoodleError) || !AUTH_ERRORS.has(e.errorcode) || !this.canRelogin())
        throw e;
      log.info('Aules token expired; logging in again');
      // If another request already renewed the token, reuse it instead of logging in again.
      if (this.token === used) this.token = undefined;
      const fresh = this.token ?? (await this.relogin());
      return op(fresh);
    }
  }

  /**
   * Call a Moodle web service function. Unless disabled, the "General" section (section 0) of
   * every course and everything inside it is removed from the result before it is returned.
   */
  async call<T = unknown>(wsfunction: string, params: Record<string, Param> = {}): Promise<T> {
    if (!this.cfg.hideGeneralSection) return this.rawCall<T>(wsfunction, params);
    if (wsfunction === 'core_course_get_contents') {
      const secs = await this.rawCall(wsfunction, params);
      collectBlocked(secs, this.blocked);
      return stripGeneralSection(secs) as T;
    }
    if (NO_MODULE_DATA.has(wsfunction)) return this.rawCall<T>(wsfunction, params);
    await this.loadBlocked();
    if (paramsTouchBlocked(params as Record<string, unknown>, this.blocked))
      throw new MoodleError(
        'That activity is in the hidden "General" section of its course.',
        'hiddensection',
        wsfunction,
      );
    return pruneBlocked(await this.rawCall<T>(wsfunction, params), this.blocked);
  }

  /** Learn which activities live in section 0 of the user's courses (cached for a few minutes). */
  private async loadBlocked(): Promise<void> {
    if (Date.now() - this.blockedAt < BLOCKED_TTL_MS) return;
    this.blockedInFlight ??= this.refreshBlocked().finally(
      () => (this.blockedInFlight = undefined),
    );
    return this.blockedInFlight;
  }

  private async refreshBlocked(): Promise<void> {
    try {
      const r = await this.rawCall<{ courses: Array<{ id: number }> }>(
        'core_course_get_enrolled_courses_by_timeline_classification',
        { classification: 'all', limit: 0 },
      );
      const fresh = emptyBlocked();
      await mapLimit(r.courses, 4, async (c) => {
        try {
          collectBlocked(await this.rawCall('core_course_get_contents', { courseid: c.id }), fresh);
        } catch (e) {
          log.warn('could not read a course to find its General section', {
            course: c.id,
            message: (e as Error).message,
          });
        }
      });
      // Never forget what we already knew: ids stay blocked even if a refresh partly fails.
      for (const k of ['cmids', 'instances', 'contexts'] as const)
        for (const v of this.blocked[k] as Set<never>) (fresh[k] as Set<never>).add(v);
      this.blocked = fresh;
      this.blockedAt = Date.now();
    } catch (e) {
      // Fail closed: without the block list nothing may be returned.
      if (e instanceof MoodleError) throw e;
      throw new MoodleError(
        `Could not work out which activities are in the General section: ${(e as Error).message}`,
        'hiddensection_unknown',
      );
    }
  }

  private async rawCall<T = unknown>(
    wsfunction: string,
    params: Record<string, Param> = {},
  ): Promise<T> {
    return this.authed(async (token) => {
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
        throw new MoodleError(e.message ?? 'Moodle error', e.errorcode ?? 'unknown', wsfunction);
      }
      return json as T;
    });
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
    return this.authed(async (token) => {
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
      const json = (await res.json()) as
        UploadedFile[] | { error?: string; errorcode?: string; exception?: string };
      if (!Array.isArray(json))
        throw new MoodleError(json.error ?? 'Upload failed', json.errorcode ?? 'uploadfailed');
      const first = json[0];
      if (!first) throw new MoodleError('Upload returned no file', 'uploadfailed');
      return first;
    });
  }

  /** Download a Moodle file URL (as returned in fileurl fields) using the web service token. */
  async download(fileurl: string): Promise<Downloaded> {
    const target = new URL(fileurl);
    const base = new URL(this.cfg.baseUrl);
    // The token must never leave Aules: same origin AND under the Aules base path.
    if (
      target.origin !== base.origin ||
      !target.pathname.startsWith(base.pathname.replace(/\/$/, '') + '/')
    ) {
      throw new MoodleError('Refusing to send the token to a host other than Aules.', 'badurl');
    }
    if (this.cfg.hideGeneralSection) {
      await this.loadBlocked();
      if (isBlockedFileUrl(fileurl, this.blocked))
        throw new MoodleError(
          'That file is in the hidden "General" section of its course.',
          'hiddensection',
        );
    }
    return this.authed(async (token) => {
      const url = new URL(fileurl);
      url.pathname = url.pathname
        .replace('/pluginfile.php', '/webservice/pluginfile.php')
        .replace('/webservice/webservice/', '/webservice/');
      url.searchParams.set('token', token);
      const res = await this.limiter.run(() =>
        this.fetchImpl(url, { signal: AbortSignal.timeout(300_000), redirect: 'manual' }),
      );
      if (res.status >= 300 && res.status < 400) {
        throw new MoodleError(
          'Unexpected redirect while downloading (refusing to follow with the token).',
          'badredirect',
        );
      }
      if (!res.ok)
        throw new MoodleError(`HTTP ${res.status} downloading file`, `http_${res.status}`);
      const contentType = res.headers.get('content-type') ?? 'application/octet-stream';
      if (contentType.includes('application/json')) {
        const j = (await res.json()) as { error?: string; errorcode?: string };
        throw new MoodleError(j.error ?? 'Download refused', j.errorcode ?? 'downloadfailed');
      }
      return { data: Buffer.from(await res.arrayBuffer()), contentType };
    });
  }
}
