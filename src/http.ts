import express from 'express';
import { timingSafeEqual } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { hostHeaderValidation } from '@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js';
import type { Config } from './config.js';
import type { MoodleClient } from './moodle/client.js';
import { createServer, SERVER_VERSION } from './server.js';
import { log } from './util/log.js';
import { readAsset } from './assets.js';
import { accessLog, ipAllowlist, rateLimit, securityHeaders } from './http-security.js';

const isLoopback = (h: string) => ['127.0.0.1', 'localhost', '::1'].includes(h);

/** Loopback names are always accepted so local health checks keep working; they cannot be used for DNS rebinding. */
const LOOPBACK_HOSTNAMES = ['localhost', '127.0.0.1', '[::1]'];

/** Shorter tokens are too easy to guess; `openssl rand -hex 32` gives 64 characters. */
export const MIN_TOKEN_LENGTH = 32;

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function createHttpApp(client: MoodleClient, cfg: Config) {
  const app = express();
  app.disable('x-powered-by');
  if (cfg.trustProxy !== undefined) app.set('trust proxy', cfg.trustProxy);
  app.use(securityHeaders());
  app.use(accessLog());
  app.use(rateLimit(cfg.rateLimitPerMinute));
  if (cfg.allowedHosts.length > 0) {
    app.use(hostHeaderValidation([...LOOPBACK_HOSTNAMES, ...cfg.allowedHosts]));
  }

  // Public, static, no data: the icons, robots.txt and the landing page. Claude takes a custom connector's
  // icon from the domain's favicon through Google's favicon service, whose requests come from Google rather
  // than from the allowed client IPs, so these routes are served before the IP allowlist.
  const asset =
    (file: string, type: string): express.RequestHandler =>
    (_req, res) => {
      const data = readAsset(file);
      if (!data) return void res.status(404).end();
      res.type(type).set('Cache-Control', 'public, max-age=86400').send(data);
    };
  app.get('/favicon.ico', asset('favicon.ico', 'image/x-icon'));
  app.get('/icon.png', asset('icon-256.png', 'image/png'));
  app.get('/icon-512.png', asset('icon-512.png', 'image/png'));
  app.get('/apple-touch-icon.png', asset('apple-touch-icon.png', 'image/png'));
  app.get('/apple-touch-icon-precomposed.png', asset('apple-touch-icon.png', 'image/png'));

  // Google reads robots.txt and the home page (which links the icon) before fetching a favicon.
  app.get('/robots.txt', (_req, res) => {
    res.type('text/plain').send('User-agent: *\nDisallow: /mcp\nDisallow: /health\n');
  });
  // Landing page for people who open the URL in a browser (and the page Google reads to find the icon).
  app.get('/', (_req, res) => {
    res
      .type('html')
      .send(
        `<!doctype html><meta charset="utf-8"><title>Aules MCP</title><link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/png" sizes="256x256" href="/icon.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><meta property="og:title" content="aulesgva-mcp-server"><meta property="og:image" content="/icon-512.png">` +
          `<body style="font-family:system-ui;text-align:center;margin-top:12vh"><img src="/icon.png" width="120" alt="">` +
          `<h1>aulesgva-mcp-server</h1><p>MCP endpoint: <code>POST /mcp</code> &middot; <a href="/health">health</a> &middot; ` +
          `<a href="https://github.com/SergiJuan/aulesgva-mcp-server">source</a></p>`,
      );
  });

  if (cfg.allowedIps.length > 0) app.use(ipAllowlist(cfg.allowedIps));
  // Parsed per route, after authentication, so unauthenticated clients cannot make us read large bodies.
  const json = express.json({ limit: '30mb' });
  const drafts = new Map<number, string[]>();

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', name: 'aulesgva-mcp-server', version: SERVER_VERSION });
  });

  const auth: express.RequestHandler = (req, res, next) => {
    if (!cfg.authToken) return next();
    const m = /^Bearer (.+)$/.exec(req.header('authorization') ?? '');
    // Only for clients that cannot set headers, and only when explicitly enabled: URLs end up in proxy logs.
    const fromQuery =
      cfg.allowQueryToken && typeof req.query.token === 'string' ? req.query.token : undefined;
    const given = m?.[1] ?? fromQuery;
    if (given && safeEqual(given, cfg.authToken)) return next();
    res
      .status(401)
      .json({ jsonrpc: '2.0', error: { code: -32001, message: 'Unauthorized' }, id: null });
  };

  // Stateless mode: a fresh server+transport per request; scales horizontally and survives restarts.
  app.post('/mcp', auth, json, async (req, res) => {
    const server = createServer(client, cfg, drafts);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e) {
      log.error('mcp request failed', { message: (e as Error).message });
      if (!res.headersSent)
        res
          .status(500)
          .json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null });
    }
  });
  const notAllowed: express.RequestHandler = (_req, res) => {
    res
      .status(405)
      .set('Allow', 'POST')
      .json({
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Method not allowed (stateless server: use POST)' },
        id: null,
      });
  };
  app.get('/mcp', notAllowed);
  app.delete('/mcp', notAllowed);
  return app;
}

/** Refuses to start with an unsafe HTTP configuration. */
export function assertHttpSecurity(cfg: Config): void {
  if (cfg.authToken && cfg.authToken.length < MIN_TOKEN_LENGTH) {
    throw new Error(
      `AULES_MCP_AUTH_TOKEN must be at least ${MIN_TOKEN_LENGTH} characters (try: openssl rand -hex 32).`,
    );
  }
  if (!cfg.authToken && !isLoopback(cfg.host)) {
    throw new Error(
      'Refusing to listen on a non-loopback host without AULES_MCP_AUTH_TOKEN. Set a long random token.',
    );
  }
}

export function startHttp(client: MoodleClient, cfg: Config): void {
  assertHttpSecurity(cfg);
  if (!cfg.authToken) log.warn('HTTP server running WITHOUT authentication (loopback only).');
  createHttpApp(client, cfg).listen(cfg.port, cfg.host, () =>
    log.info(`Aules MCP listening on http://${cfg.host}:${cfg.port}/mcp`),
  );
}
