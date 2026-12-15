# Deploy on a Docker host (Proxmox/Dockge) behind Caddy

For the setup where the MCP runs in a Docker host (for example an LXC in Proxmox managed with Dockge) and a
**separate machine** runs Caddy and faces the internet. Claude connectors call your server from Anthropic's
cloud, so it needs a public HTTPS hostname; the layers below keep everything else out.

```
claude.ai / Claude mobile
        │  HTTPS, from Anthropic's IP ranges only
        ▼
Caddy (proxy machine)   drops other IPs, allows only /mcp and the icons, checks the bearer shape
        │  HTTP on the private network
        ▼
Docker host :MCP_PORT   container: read-only filesystem, no capabilities, non-root,
                        token + Host + IP checks + rate limit, writes disabled
```

Every layer is independent: a request must come from Anthropic's ranges, carry a 32+ character token and name your
hostname, and the account behind it is read-only unless you turn writes on. The only exceptions are the
connector's icon files, `robots.txt` and the landing page, which are public and static.

## 1. Put the project on the Docker host

Pick one:

```bash
# A) clone it (as root, or any user that can write to the stacks folder)
git clone https://github.com/SergiJuan/aulesgva-mcp-server.git /opt/stacks/aulesgva-mcp
```

```bash
# B) from your PC, without pushing anything: pack the committed files and copy them over
git archive -o aulesgva-mcp.tar.gz HEAD
scp aulesgva-mcp.tar.gz user@docker-host:/tmp/
# on the Docker host:
mkdir -p /opt/stacks/aulesgva-mcp && tar -xzf /tmp/aulesgva-mcp.tar.gz -C /opt/stacks/aulesgva-mcp
```

`/opt/stacks` is Dockge's default stacks folder; the stack then appears in Dockge by itself.

## 2. Create the `.env`

```bash
cd /opt/stacks/aulesgva-mcp
cp .env.docker.example .env
chmod 600 .env
nano .env
```

Fill in your Aules login, the Docker host's address (`MCP_BIND_IP`), a free `MCP_PORT` (the published port must not
collide with other stacks), your public hostname (`AULES_MCP_ALLOWED_HOSTS`), the proxy's IP
(`AULES_MCP_TRUST_PROXY`) and a freshly generated token. Never paste the token or your password in chats or issues.

Keep `AULES_ALLOW_WRITES=false` on a hosted instance. With it off, the assistant can read courses, deadlines, grades,
forums and messages but cannot submit work, send messages or post. The compose file also forces
`AULES_ALLOW_LOCAL_FILES=false`.

## 3. Start it

- **Dockge:** open the stack and press **Deploy** (the first build takes a couple of minutes).
- **Terminal:**

```bash
cd /opt/stacks/aulesgva-mcp
docker compose up -d --build
docker compose logs --tail 20
```

You should see `Aules MCP listening on http://0.0.0.0:3000/mcp`. If a security setting is missing or invalid the
container exits and the log says which one (for example a token shorter than 32 characters).

## 4. Caddy (on the proxy machine)

```caddyfile
aules.example.com {
	log {
		output file /var/log/caddy/aules-access.log {
			roll_size 10MiB
			roll_keep 5
		}
	}

	header {
		Strict-Transport-Security "max-age=31536000"
		X-Content-Type-Options "nosniff"
		Referrer-Policy "no-referrer"
		-Server
	}

	route {
		# 1. Public static pages, open to any IP: Claude gets the connector's icon from the domain's favicon
		#    through Google's favicon service. Google does not come from Anthropic's ranges and needs the home
		#    page and robots.txt as well as the icon files. No data here.
		@icons {
			method GET HEAD
			path / /robots.txt /favicon.ico /icon.png /icon-512.png /apple-touch-icon.png /apple-touch-icon-precomposed.png
		}
		handle @icons {
			reverse_proxy 10.0.0.20:3001
		}

		# 2. Everything else: only Anthropic's outbound ranges; anyone else gets the connection dropped
		@outsider not remote_ip 160.79.104.0/21 153.61.208.0/20
		abort @outsider

		# 3. The MCP endpoint: require a bearer token shaped like ours before reaching the backend
		handle /mcp {
			@no_bearer not header_regexp Authorization "^Bearer\s+\S{32,}$"
			respond @no_bearer 401

			request_body {
				max_size 2MB
			}
			reverse_proxy 10.0.0.20:3001
		}

		# Everything else (including /health and the landing page) is not exposed
		respond 404
	}
}
```

Replace `aules.example.com` and `10.0.0.20:3001` (the Docker host and `MCP_PORT`). The 2 MB body limit is plenty with
writes off; raise it if you later enable uploads.

```bash
caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy
```

Caddy discards the client's own `X-Forwarded-For` and sets the real one, and the MCP trusts it only from the IP in
`AULES_MCP_TRUST_PROXY`, so nobody can pose as Anthropic by sending that header. If the hostname goes through
**Cloudflare's orange-cloud proxy**, Caddy sees Cloudflare's IPs instead of Anthropic's and would block everything:
use DNS-only for this name, or filter on the client IP that Cloudflare forwards.

## 5. Network

The published port should be reachable **only from the proxy machine**. Add a firewall rule (router, OPNsense,
Proxmox firewall) that allows the proxy's IP to `MCP_BIND_IP:MCP_PORT` and drops the rest. The token and the
other checks still apply without it, but this closes the door for the rest of your LAN.

## 6. Test

From the proxy machine, simulating what Caddy forwards from Anthropic:

```bash
# no token -> 401
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://10.0.0.20:3001/mcp \
  -H 'Host: aules.example.com' -H 'X-Forwarded-For: 160.79.104.10'

# not an Anthropic IP -> 403
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://10.0.0.20:3001/mcp \
  -H 'Host: aules.example.com' -H 'X-Forwarded-For: 8.8.8.8'

# another Host name -> 403
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://10.0.0.20:3001/mcp \
  -H 'Host: other.example.com' -H 'X-Forwarded-For: 160.79.104.10'
```

From the internet (your own connection is not in Anthropic's ranges), the request must be dropped:

```bash
curl -i https://aules.example.com/mcp      # on Windows PowerShell use curl.exe
# curl: (52) Empty reply from server
```

The container log shows the client IP the server saw for each request (`ip`). If it is the proxy's IP instead of
`160.79.104.x`, `AULES_MCP_TRUST_PROXY` does not match the proxy machine's address.

## 7. Add it to Claude

_Settings → Connectors → Add custom connector_:

1. Name `Aules`, URL `https://aules.example.com/mcp`, then **Continue**.
2. Authentication: **No sign-in**. Under **Request headers** add `authorization` with the value `Bearer <your token>`
   (the word Bearer, one space, the token) and mark it required. Claude shows the value only once and it cannot be
   edited later: to change it, delete the connector and add it again.
3. Open a new conversation, enable the connector and ask for `aules_whoami`.

Request headers are a beta and not on every account. If your account has no such section, the fallback is
`AULES_MCP_ALLOW_QUERY_TOKEN=true` with `?token=<token>` in the URL; the token then ends up in logs, and the
`@no_bearer` check in Caddy has to be removed because there is no `Authorization` header.

## 8. Connector icon

Claude shows a custom connector with the icon of your domain's favicon, fetched through Google's favicon service
(the `icons` field of the MCP `serverInfo` is not used for custom connectors). Google's requests do not come from
Anthropic's ranges, and before reading `/favicon.ico` it fetches `robots.txt` and the home page, so those are open
in both Caddy and the server. If they are dropped, Google treats the site as unreachable and never fetches the icon. Check what Google sees:

```
https://www.google.com/s2/favicons?domain=aules.example.com&sz=64
```

It must answer 200 with your logo; a 404 with a generic globe means Google cannot read `/favicon.ico`. Google and
Claude cache the result, so the new icon can take hours to appear; if it does not, remove the connector and add it
again.

## 9. Updating

Pull or copy the new code over `/opt/stacks/aulesgva-mcp` (your `.env` is not part of the repository) and rebuild:

```bash
cd /opt/stacks/aulesgva-mcp
docker compose up -d --build
```

Dockge's Update button pulls images but does not necessarily rebuild one you built locally, so use the command above
after a code change.

## 10. If you think the token leaked

Generate a new one, put it in `.env`, run `docker compose up -d`, then delete and re-add the Claude connector with the
new header. Rotate your Aules password too if the `.env` itself was exposed.
