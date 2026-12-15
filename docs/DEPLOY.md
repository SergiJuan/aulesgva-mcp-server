# Hosting the HTTP server

## 1. Run it

```bash
cp .env.example .env     # AULES_USER, AULES_PASSWORD, AULES_MCP_AUTH_TOKEN (long random), HOST=0.0.0.0
npm ci && npm run build && npm run start:http
```

Generate a token: `openssl rand -hex 32`. Endpoints: `POST /mcp` (MCP), `GET /health`.

## 2. Docker

```bash
docker compose up -d --build
```

`docker-compose.yml` reads `.env`, binds `127.0.0.1:3000` (put a TLS reverse proxy in front).

## 3. Reverse proxy (Caddy example)

```
aules.example.com {
  reverse_proxy 127.0.0.1:3000
}
```

Always serve over HTTPS: the bearer token and your Aules data travel through it.

## 4. Connect Claude

- **Clients that allow headers** (Claude Code, Inspector): `claude mcp add --transport http aules https://aules.example.com/mcp --header "Authorization: Bearer <token>"`.
- **Claude on the web/mobile (custom connector)**: the UI cannot send custom headers; use the URL with the token as query: `https://aules.example.com/mcp?token=<token>`. The token then appears in proxy logs — disable URL logging for `/mcp` and rotate it if leaked.

> The existing Trade Republic MCP is not wired the same way: its local source has no HTTP client authentication, so its hosted protection (proxy/token) lives outside that repo. This server enforces the bearer token itself, so it is safe even behind a plain proxy.

## 5. Hardening checklist

- Keep `AULES_ALLOW_WRITES=false` on the cloud instance unless you really need it.
- `AULES_ALLOW_LOCAL_FILES` is off in HTTP mode: upload with `content_base64` instead of paths.
- Use a dedicated long token; restrict by IP at the proxy if possible.
- Aules credentials are the same as your NIA login: store `.env` with mode 600 and never commit it.
