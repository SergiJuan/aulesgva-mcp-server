# Troubleshooting

## "Aules rejected the login"

Wrong `AULES_USER` / `AULES_PASSWORD`. The user is your **NIA**. Log in at https://aules.edu.gva.es/fp/ to confirm the password. The server never retries a wrong password (avoids lockouts).

## "Write operations are disabled on this server"

Intentional. Set `AULES_ALLOW_WRITES=true` (and restart) to enable upload/submit/post/message tools. Irreversible ones still need `confirm=true` after a preview.

## The assistant says it "lost the session"

It should not: expired tokens are renewed automatically. If you see it, check that `AULES_USER` and `AULES_PASSWORD` are set (with only `AULES_TOKEN` it cannot renew) and look at the logs for `Aules token expired; logging in again`.

## The client cannot start the server (stdio)

- Use an **absolute path** in `args` and run `npm run build` first.
- Run `node /absolute/path/dist/index.js` in a terminal: it must print `Aules MCP running on stdio` on stderr and wait.
- Missing credentials → `Missing credentials: set AULES_USER and AULES_PASSWORD`. The server reads `.env` from the project folder regardless of the client's working directory (or set `AULES_ENV_FILE`).
- Test without a client: `node scripts/smoke.mjs aules_whoami`.

## HTTP: 401 Unauthorized

The token is wrong or missing. Send `Authorization: Bearer <token>`. `?token=<token>` only works with `AULES_MCP_ALLOW_QUERY_TOKEN=true`.

## HTTP: 403 Forbidden or 429 Too many requests

403 means the client IP is not in `AULES_MCP_ALLOWED_IPS` or the Host header is not in `AULES_MCP_ALLOWED_HOSTS`; the request log shows the IP the server saw (behind a proxy, set `AULES_MCP_TRUST_PROXY` to the proxy's IP). 429 means more than `AULES_MCP_RATE_LIMIT_PER_MINUTE` requests from one IP in a minute.

## HTTP: "AULES_MCP_AUTH_TOKEN must be at least 32 characters"

Generate a longer one: `openssl rand -hex 32`.

## HTTP: "Refusing to listen on a non-loopback host without AULES_MCP_AUTH_TOKEN"

Set a token (`openssl rand -hex 32`) or bind to `127.0.0.1` and use a proxy.

## Docker container unhealthy

`docker compose logs aulesgva-mcp`. The health check calls `GET /health`; if the app exits at start it is almost always a missing `AULES_USER`/`AULES_PASSWORD` in `.env`.

## "This function is not available" / "access control exception"

Aules does not expose that Moodle function to students, or you lack permission (e.g. listing participants). `aules_list_ws_functions` shows what your account can call.

## A PDF returns no text

It is probably image-only (slides exported as pictures). The PDF is attached instead; for local installs it is also saved to `AULES_DOWNLOAD_DIR`.

## Dates look off

Set `AULES_TIMEZONE` (IANA name, default `Europe/Madrid`).

## Still stuck?

Open an issue with the tool name, the arguments (without personal data) and the error text. Never paste tokens or passwords.
