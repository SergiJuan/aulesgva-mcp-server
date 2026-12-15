# Claude Desktop

Transport: **stdio** (runs on your machine, nothing is exposed to the internet).

1. Build the server: `npm install && npm run build`, and create `.env` (see the README).
2. Open the config file:
   - macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
   - Windows: `%APPDATA%\Claude\claude_desktop_config.json`
3. Add:

```json
{
  "mcpServers": {
    "aules": {
      "command": "node",
      "args": ["/absolute/path/to/aulesgva-mcp-server/dist/index.js"]
    }
  }
}
```

4. Restart Claude Desktop. The `aules` tools appear in the tools menu; try _"What do I have due this week?"_

Optional: add `"env": { "AULES_ALLOW_WRITES": "true" }` only when you want it to be able to deliver work.

The bundled skill ([`skills/aules`](../../skills/aules/SKILL.md)) can be added as a Claude skill to improve how Claude chains the tools.
