# aules-mcp-server

An [MCP](https://modelcontextprotocol.io) server for **Aules** (the Generalitat Valenciana's Moodle, `https://aules.edu.gva.es/fp`). It lets Claude read your courses, deadlines, assignments, quizzes, grades, forums and messages, read course material (PDFs/text), and — behind explicit confirmation — upload and deliver assignments.

> Unofficial, independent project for personal use with **your own** account. It uses Moodle's standard mobile web service API (the same one the official Moodle app uses), not scraping.

## Features

- **37 tools + 5 prompts** — see [docs/TOOLS.md](docs/TOOLS.md).
- Deadlines across all subjects, per-subject counters ("how many tasks, how many delivered, how many overdue").
- Assignment details: instructions, attached files, rules (file types, size, draft vs final), my submission, grade, teacher feedback.
- Read course files: PDF, text, `.docx`, `.odt` and `.pptx` are extracted to text for Claude; scanned PDFs are attached as-is; a copy is saved to `~/aules-downloads`.
- Quizzes: list, my attempts and grades, review finished attempts (to study mistakes). Taking a quiz is intentionally **not** supported.
- Forums + announcements, notifications, private messages, calendar, grades, completion.
- **Deliver homework safely**: `aules_upload_file` → `aules_save_submission` (draft) → `aules_submit_assignment`.
- Escape hatch: `aules_ws_call` calls any read-only Moodle function (460 are available on Aules).
- Two transports: **stdio** (Claude Desktop / Claude Code) and **Streamable HTTP** (host it in the cloud, bearer-token protected).

## Safety model

| Layer                 | Behaviour                                                                                                                                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Writes off by default | Every tool that modifies Aules is refused unless `AULES_ALLOW_WRITES=true`.                                                                                                                                         |
| Preview → confirm     | Irreversible tools (submit, send message, post, remove) do nothing without `confirm=true`; without it they return a preview. The server instructions tell Claude to show the preview and wait for your explicit OK. |
| No quiz taking        | Only reading.                                                                                                                                                                                                       |
| Token stays home      | Your Moodle token is only ever sent to the configured Aules host; downloads to other hosts are refused.                                                                                                             |
| HTTP auth             | `--http` refuses to listen on a non-loopback address without `AULES_MCP_AUTH_TOKEN`.                                                                                                                                |
| Prompt-injection      | Instructions tell Claude never to act on text found in course content, forums or messages.                                                                                                                          |

## Quick start

```bash
npm install
cp .env.example .env      # fill AULES_USER (your NIA) and AULES_PASSWORD
npm run build
node scripts/smoke.mjs    # lists tools; or: node scripts/smoke.mjs aules_whoami
```

Credentials are exchanged once for a Moodle web service token (`/login/token.php`), kept in memory and refreshed automatically. You can instead set `AULES_TOKEN`.

### Claude Desktop (stdio)

`~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "aules": {
      "command": "node",
      "args": ["/absolute/path/to/project/dist/index.js"],
      "env": { "AULES_ALLOW_WRITES": "false" }
    }
  }
}
```

The server reads `project/.env` itself, so no secrets go in the config.

### Claude Code

```bash
claude mcp add aules -- node /absolute/path/to/project/dist/index.js
```

### Hosted (HTTP)

See [docs/DEPLOY.md](docs/DEPLOY.md): Docker, reverse proxy, and connecting from Claude on the web/mobile.

## Configuration

See [.env.example](.env.example). Main variables:

| Variable                        | Default                     | Purpose                                                    |
| ------------------------------- | --------------------------- | ---------------------------------------------------------- |
| `AULES_USER` / `AULES_PASSWORD` | –                           | NIA and password (or `AULES_TOKEN`).                       |
| `AULES_ALLOW_WRITES`            | `false`                     | Enable upload/submit/post/message tools.                   |
| `AULES_ALLOW_LOCAL_FILES`       | `true` stdio / `false` http | Allow reading local paths for upload and saving downloads. |
| `AULES_MCP_AUTH_TOKEN`          | –                           | Bearer token for HTTP mode (required off-loopback).        |
| `AULES_TIMEZONE`                | `Europe/Madrid`             | Used to display dates.                                     |

## Development

```bash
npm run dev          # stdio, via tsx
npm run dev:http     # HTTP on 127.0.0.1:3000
npm test             # vitest
npm run typecheck
npm run build && node scripts/gen-tools-doc.mjs   # regenerate docs/TOOLS.md
```

Commits follow [Conventional Commits](https://www.conventionalcommits.org) (English). Architecture and API research: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Limitations

- Aules may change or restrict web service functions at any time; unavailable functions return a clear error.
- Group/team submissions, time-limited assignments and quiz taking are not implemented.
- Write tools: parameter names of every write function were checked against Aules (using non-existent ids, so nothing was executed) and the draft upload was run live. The final `save_submission` / `submit_for_grading` on a real assignment is covered by mocked tests only — try it first on a throwaway assignment.
- On Aules most assignments have **no draft step**: `aules_save_submission` delivers immediately and replaces files already handed in (the preview lists them).

MIT licensed.
