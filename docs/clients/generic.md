# MCP Inspector and other clients

**Try the server without any AI client** using the official inspector:

```bash
npm run build
npx @modelcontextprotocol/inspector node dist/index.js
```

**Generic rules**

- _stdio_ clients: command `node`, args `["/absolute/path/to/dist/index.js"]`, credentials come from `.env` (or the client's `env` block).
- _HTTP_ clients: `POST https://host/mcp` (Streamable HTTP, stateless, JSON responses), `Authorization: Bearer <token>`; `GET /health` for monitoring.
- Quick CLI check without a client: `node scripts/smoke.mjs aules_whoami`.
