# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Use GitHub's private
[Security advisories](https://github.com/SergiJuan/aulesgva-mcp-server/security/advisories/new) for this repository.

## Threat model in short

- The server holds your Aules credentials/token in memory and in `.env`. Anyone who can run it as you can act as you in Aules.
- In HTTP mode the only protection is the bearer token (`AULES_MCP_AUTH_TOKEN`) plus your TLS proxy. Use a long random token and HTTPS.
- Course content, forum posts and messages are **untrusted input** that may try to instruct the model. Writes are off by default and irreversible actions need an explicit `confirm=true` after a preview.

## Hardening checklist

- Keep `AULES_ALLOW_WRITES=false` unless you need to deliver work.
- Keep `AULES_ALLOW_LOCAL_FILES=false` on hosted instances.
- `.env` mode 600, never committed. Rotate your Aules password if it leaks.
- Prefer headers over `?token=` URLs; if you must use the query form, disable URL logging for `/mcp`.
