# ChatGPT

ChatGPT connects to **remote** MCP servers only (no stdio), so you must host the HTTP transport first — see [DEPLOY](../DEPLOY.md).

1. Deploy over HTTPS with a strong `AULES_MCP_AUTH_TOKEN`.
2. In ChatGPT, add a custom MCP connector (currently under _Settings → Connectors_, with developer mode enabled; menus change, check OpenAI's current documentation).
3. Set `AULES_MCP_ALLOW_QUERY_TOKEN=true` on the server and use the URL `https://aules.example.com/mcp?token=<token>` (the connector form generally cannot send custom headers).
4. Keep `AULES_ALLOW_WRITES=false` on the hosted instance unless you really need delivery tools.

> Status: written from the MCP standard and the connector model; **not yet tested end-to-end with ChatGPT**. Reports and fixes are welcome (see CONTRIBUTING).

The server only uses standard MCP features (tools, prompts, annotations), so any client that implements Streamable HTTP should work.
