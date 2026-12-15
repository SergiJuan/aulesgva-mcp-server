# Claude Code

**stdio (local):**

```bash
claude mcp add aules -- node /absolute/path/to/aulesgva-mcp-server/dist/index.js
```

**HTTP (self-hosted, see [DEPLOY](../DEPLOY.md)):**

```bash
claude mcp add --transport http aules https://aules.example.com/mcp \
  --header "Authorization: Bearer <token>"
```

Check with `claude mcp list`, then ask _"list my pending assignments"_. To enable delivery tools, pass `-e AULES_ALLOW_WRITES=true` when adding the stdio server.
