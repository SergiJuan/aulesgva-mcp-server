# Deployment guide

The HTTP transport is **stateless** (`POST /mcp`), has a `GET /health` probe and a small landing page at `/` (with the server icon, which some clients show when you add the server as a connector). Authentication is a bearer token you choose.

> Self-hosting means your Aules credentials live on that machine. Use a dedicated host/VPS you trust, keep writes off unless needed, and read the [hardening checklist](#hardening-checklist).

## Contents

1. [Prepare the configuration](#1-prepare-the-configuration)
2. [Choose a way to run it](#2-choose-a-way-to-run-it)
3. [Put HTTPS in front](#3-put-https-in-front)
4. [Connect a client](#4-connect-a-client)
5. [Operate it](#5-operate-it)
6. [Hardening checklist](#hardening-checklist)

## 1. Prepare the configuration

```bash
cp .env.example .env
chmod 600 .env
```

Minimum for a hosted instance:

```bash
AULES_USER=your_NIA
AULES_PASSWORD=your_password
AULES_MCP_AUTH_TOKEN=<output of: openssl rand -hex 32>
AULES_ALLOW_WRITES=false     # turn on only if you want delivery tools in the cloud
```

`AULES_ALLOW_LOCAL_FILES` is off automatically in HTTP mode. To upload files remotely the assistant sends them as `content_base64`.

## 2. Choose a way to run it

### A. Docker Compose (build locally)

```bash
docker compose up -d --build
curl http://127.0.0.1:3000/health        # {"status":"ok",...}
```

Binds to `127.0.0.1:3000` only; the container runs as a non-root user with a read-only filesystem, no capabilities and `no-new-privileges`.

### B. Prebuilt image from GHCR

Tagged releases are published to `ghcr.io/sergijuan/aulesgva-mcp-server` (linux/amd64 and arm64):

```bash
docker run -d --name aulesgva-mcp --restart unless-stopped \
  --env-file .env -p 127.0.0.1:3000:3000 \
  --read-only --cap-drop ALL --security-opt no-new-privileges:true \
  ghcr.io/sergijuan/aulesgva-mcp-server:latest
```

### C. Docker Compose + Caddy (automatic HTTPS)

For a VPS with a domain whose DNS points to it (ports 80 and 443 open):

```bash
MCP_DOMAIN=aules.example.com docker compose -f docker-compose.caddy.yml up -d --build
```

Caddy obtains and renews the Let's Encrypt certificate and proxies to the server. Access logging is disabled so `?token=` URLs are never written to disk.

### D. Docker Compose + Cloudflare Tunnel (no open ports)

Good for a home server. Create a tunnel in Cloudflare Zero Trust, add a public hostname pointing to `http://aulesgva-mcp:3000`, then:

```bash
CLOUDFLARE_TUNNEL_TOKEN=<tunnel token> docker compose -f docker-compose.cloudflared.yml up -d --build
```

### E. Without Docker (Node + systemd)

```bash
npm ci && npm run build
```

`/etc/systemd/system/aulesgva-mcp.service`:

```ini
[Unit]
Description=Aules MCP server
After=network-online.target

[Service]
WorkingDirectory=/opt/aulesgva-mcp-server
EnvironmentFile=/opt/aulesgva-mcp-server/.env
Environment=HOST=127.0.0.1 PORT=3000
ExecStart=/usr/bin/node dist/index.js --http
Restart=always
User=aules
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now aulesgva-mcp
```

With pm2 instead: `pm2 start dist/index.js --name aules-mcp -- --http`.

## 3. Put HTTPS in front

Options C and D already include it. For your own proxy:

**Caddy**

```
aules.example.com {
  reverse_proxy 127.0.0.1:3000
  log {
    output discard
  }
}
```

**nginx**

```nginx
server {
  server_name aules.example.com;
  listen 443 ssl;                      # + your certificate directives
  access_log off;                      # keeps ?token= out of logs
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 30m;
  }
}
```

**Traefik** — route `Host(\`aules.example.com\`)` to port 3000 with a Let's Encrypt resolver.

Always serve over HTTPS: the bearer token and your Aules data travel through it.

## 4. Connect a client

Pick your client in [docs/clients](clients/). In short:

- **Clients that can send headers** (Claude Code, MCP Inspector, most editors): URL `https://aules.example.com/mcp` + header `Authorization: Bearer <token>`.
- **Claude custom connectors**: choose _No sign-in_ and add the request header `authorization` = `Bearer <token>` (the "Request headers" section; it is a beta and not on every account).
- **URL-only forms** (ChatGPT connectors, Claude accounts without request headers): set `AULES_MCP_ALLOW_QUERY_TOKEN=true` and use `https://aules.example.com/mcp?token=<token>`. The token then shows up in any URL logging — keep access logs off for this host and rotate the token if it leaks.

### Connector icon

The server announces the project logo (`assets/logo.png`) in its MCP `serverInfo.icons` and serves it at `/favicon.ico` (multi-size), `/icon.png`, `/icon-512.png` and `/apple-touch-icon.png`, with the matching `<link rel="icon">` tags on `/`. Claude shows a custom connector with the domain's favicon, fetched through Google's favicon service (check it at `https://www.google.com/s2/favicons?domain=aules.example.com&sz=64`; a 404 means Google cannot read `/favicon.ico`). Those requests do not come from the allowed client IPs, so the icon routes, `robots.txt` and the landing page are served before the IP allowlist. Some clients only read the icon when the connector is added, so remove and re-add it after deploying. To use your own image, replace the files in `assets/` (keep the names).

### Extra hardening for a public hostname

All optional, set in `.env`:

- `AULES_MCP_ALLOWED_HOSTS=aules.example.com` rejects requests for any other Host name.
- `AULES_MCP_ALLOWED_IPS=160.79.104.0/21,153.61.208.0/20` only lets Anthropic's outbound ranges in (see Anthropic's IP address page). Pair it with `AULES_MCP_TRUST_PROXY=<your proxy's IP>` (or `loopback`) so the real client IP behind the proxy is used; `true` is refused.
- `AULES_MCP_RATE_LIMIT_PER_MINUTE` (default 120) throttles each client IP, including token guessing.
- Each request is logged (IP, path, status, MCP method and tool name) without the query string, headers or arguments.
- For a Docker host (Proxmox/Dockge) with Caddy on another machine, see [DEPLOY-PROXMOX.md](DEPLOY-PROXMOX.md).

## 5. Operate it

| Task                  | Command                                                                     |
| --------------------- | --------------------------------------------------------------------------- |
| Health                | `curl https://aules.example.com/health`                                     |
| Logs (Docker)         | `docker compose logs -f aulesgva-mcp`                                       |
| Update (build)        | `git pull && docker compose up -d --build`                                  |
| Update (image)        | `docker pull ghcr.io/sergijuan/aulesgva-mcp-server && docker compose up -d` |
| Rotate token          | change `AULES_MCP_AUTH_TOKEN`, restart, update the client                   |
| Rotate Aules password | change it in Aules, then in `.env`, restart                                 |

Logs go to stderr and never contain passwords or tokens. The server renews its Aules token by itself, so it can run for months without restarts.

## Hardening checklist

- Keep `AULES_ALLOW_WRITES=false` on hosted instances unless you need delivery tools.
- Use a long random `AULES_MCP_AUTH_TOKEN` (the server refuses to listen off-loopback without one).
- HTTPS only; disable access logs or at least URL logging for `/mcp`.
- `.env` with mode 600, never committed; the repo's `.gitignore` excludes it.
- Restrict by IP or put it behind a private network (Tailscale/WireGuard) if you can.
- Treat the host like a password manager: updates, SSH keys only, firewall.
