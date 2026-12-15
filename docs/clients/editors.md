# Cursor, VS Code, Windsurf and other editors

All use **stdio** with the same command.

**Cursor** — `~/.cursor/mcp.json` (or project `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "aules": { "command": "node", "args": ["/absolute/path/to/aulesgva-mcp-server/dist/index.js"] }
  }
}
```

**VS Code (Copilot agent mode)** — `.vscode/mcp.json`:

```json
{
  "servers": {
    "aules": {
      "type": "stdio",
      "command": "node",
      "args": ["/absolute/path/to/aulesgva-mcp-server/dist/index.js"]
    }
  }
}
```

**Windsurf and similar** — add the same `mcpServers` entry in their MCP settings.

Config file names and locations change between versions; if yours differs, look for "MCP servers" in the editor settings and use the same command and args.
