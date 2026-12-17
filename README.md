<div align="center">
  <img src="assets/logo.png" width="200" alt="aulesgva-mcp-server logo">

# aulesgva-mcp-server — Aules MCP Server

An unofficial [Model Context Protocol](https://modelcontextprotocol.io) server for **Aules** (Moodle). It lets any MCP-compatible AI assistant read your courses, deadlines, assignments, grades and course files — and, only when you say so, upload and deliver homework.

![GitHub stars](https://img.shields.io/github/stars/SergiJuan/aulesgva-mcp-server)
![GitHub forks](https://img.shields.io/github/forks/SergiJuan/aulesgva-mcp-server)
![CI](https://github.com/SergiJuan/aulesgva-mcp-server/actions/workflows/ci.yml/badge.svg)

![Node](https://img.shields.io/badge/Node-20+-green)
![MCP](https://img.shields.io/badge/MCP-stdio%20%7C%20Streamable%20HTTP-blue)
![Docker](https://img.shields.io/badge/Docker-ready-2496ED)
![GitHub last commit](https://img.shields.io/github/last-commit/SergiJuan/aulesgva-mcp-server?color=green)
![GitHub License](https://img.shields.io/github/license/SergiJuan/aulesgva-mcp-server)

</div>

---

> [!WARNING]
> **Unofficial project.** Not affiliated with or endorsed by the Generalitat Valenciana, Conselleria d'Educació or Moodle. It talks to Aules through Moodle's standard mobile web service with **your own account**. Follow your centre's rules: delivering work is _your_ responsibility, so always review what the assistant proposes before approving a submission.

## Table of Contents

- [Features](#features)
- [How it works](#how-it-works)
- [Requirements](#requirements)
- [Installation](#installation)
- [Connect your client](#connect-your-client)
- [Quick Start](#quick-start)
- [Examples](#examples)
- [Configuration](#configuration)
- [Tools](#tools)
- [Safety model](#safety-model)
- [Deployment (Docker & HTTP)](#deployment-docker--http)
- [Project Structure](#project-structure)
- [Development](#development)
- [Troubleshooting](#troubleshooting)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)

---

## Features

- **Deadlines** across every subject, overdue items included, with relative times ("en 4d 20h")
- **Assignments**: instructions (even when they live in a `.docx` attachment), rules (file types, size, draft vs final), your submission, grade and teacher feedback
- **Per-subject counters**: how many tasks, delivered, pending, overdue, graded
- **Course material**: PDF, text, `.docx`, `.odt` and `.pptx` are converted to text for the assistant; image-only PDFs are attached as-is
- **Quizzes**: list, your attempts and grades, review finished attempts to study mistakes (taking quizzes is deliberately not supported)
- **Grades, announcements, forums, notifications, messages, calendar, completion**
- **Deliver homework safely**: upload → save as draft → _you approve_ → submit
- **Self-healing session**: if the Aules token expires, the server logs in again by itself
- **Escape hatch**: `aules_ws_call` reaches any read-only Moodle function
- **Two transports**: stdio (local) and Streamable HTTP (self-hosted, bearer token), plus ready-to-use Docker setups
- Works with other Moodle sites too: just change `AULES_BASE_URL`

---

## How it works

```
 AI assistant ──MCP──▶ aulesgva-mcp-server ──Moodle web service (HTTPS/JSON)──▶ Aules
 (Claude, ChatGPT,      stdio  or  HTTP         login/token.php + webservice/rest
  Cursor, VS Code…)     37 tools, 5 prompts      one token, renewed automatically
```

No scraping: it uses the same mobile web service as the official Moodle app. Your NIA and password are exchanged once for a token that stays in memory. Details and API findings: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Requirements

- Node.js 20 or newer (or Docker)
- An Aules account (NIA + password) on a site with the mobile web service enabled (Aules has it)
- An MCP client: Claude, ChatGPT, Cursor, VS Code, MCP Inspector…

---

## Installation

```bash
git clone https://github.com/SergiJuan/aulesgva-mcp-server.git
cd aulesgva-mcp-server
npm install
cp .env.example .env     # put your NIA and password in .env
npm run build
```

Prefer containers? Jump to [Deployment](#deployment-docker--http).

---

## Connect your client

Every MCP client takes the same idea — _run this command_ (stdio) or _use this URL_ (HTTP). The standard stdio entry is:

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

The server reads the `.env` next to the project by itself, so no secrets go in client configs.

| Client                      | Transport     | Guide                                                            |
| --------------------------- | ------------- | ---------------------------------------------------------------- |
| Claude Desktop              | stdio         | [docs/clients/claude-desktop.md](docs/clients/claude-desktop.md) |
| Claude Code                 | stdio / HTTP  | [docs/clients/claude-code.md](docs/clients/claude-code.md)       |
| ChatGPT                     | HTTP (remote) | [docs/clients/chatgpt.md](docs/clients/chatgpt.md)               |
| Cursor · VS Code · Windsurf | stdio         | [docs/clients/editors.md](docs/clients/editors.md)               |
| MCP Inspector · others      | stdio / HTTP  | [docs/clients/generic.md](docs/clients/generic.md)               |

---

## Quick Start

Check the connection from a terminal (no AI client needed):

```bash
node scripts/smoke.mjs                  # lists all tools
node scripts/smoke.mjs aules_whoami     # who am I?
node scripts/smoke.mjs aules_upcoming_deadlines '{"days_ahead":7}'
```

Then, in your assistant: _"What do I have to hand in this week?"_

---

## Examples

| Ask the assistant                          | What happens                                             |
| ------------------------------------------ | -------------------------------------------------------- |
| "What do I have pending before Christmas?" | `aules_upcoming_deadlines` + `aules_list_assignments`    |
| "How am I doing in Bases de Datos?"        | `aules_course_assignments_summary`, `aules_get_grades`   |
| "Explain what exercise 7 asks"             | `aules_get_assignment` (+ reads the attached `.docx`)    |
| "Summarise unit 3's PDF"                   | `aules_get_course_contents` → `aules_read_resource`      |
| "Anything new from my teachers?"           | `aules_recent_announcements`                             |
| "Deliver `~/work/ex7.pdf` in exercise 7"   | checks rules → upload → **preview** → asks you → submits |

Built-in prompts: `aules_whats_pending`, `aules_weekly_plan`, `aules_course_report`, `aules_submit_assignment_flow`, `aules_study_from_quiz`. A ready-made skill (Claude format; the text works as instructions for any assistant) is in [`skills/aules`](skills/aules/SKILL.md).

---

## Configuration

Set in `.env` or as environment variables. Full template: [.env.example](.env.example).

| Variable                          | Default                         | Description                                                                                      |
| --------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------ |
| `AULES_BASE_URL`                  | `https://aules.edu.gva.es/fp`   | Moodle site root                                                                                 |
| `AULES_USER` / `AULES_PASSWORD`   | –                               | Your login. Exchanged for a token, renewed automatically                                         |
| `AULES_TOKEN`                     | –                               | Alternative to user/password (cannot auto-renew)                                                 |
| `AULES_ALLOW_WRITES`              | `false`                         | Enables upload/submit/post/message tools                                                         |
| `AULES_HIDE_GENERAL_SECTION`      | `true`                          | Hides the "General" section (section 0) of every course, and all its activities, from every tool |
| `AULES_ALLOW_LOCAL_FILES`         | `true` (stdio) / `false` (HTTP) | Read local paths for upload, save downloads                                                      |
| `AULES_DOWNLOAD_DIR`              | `~/aules-downloads`             | Where downloaded files are saved                                                                 |
| `AULES_MAX_INLINE_BYTES`          | `5242880`                       | Largest file returned inline to the assistant                                                    |
| `AULES_TIMEZONE`                  | `Europe/Madrid`                 | Date display                                                                                     |
| `AULES_MCP_AUTH_TOKEN`            | –                               | Bearer token for HTTP mode (**required** off-loopback, min. 32 chars)                            |
| `AULES_MCP_ALLOW_QUERY_TOKEN`     | `false`                         | Also accept `?token=` in the URL (it ends up in proxy logs)                                      |
| `AULES_MCP_ALLOWED_HOSTS`         | –                               | Comma-separated Host names accepted (DNS-rebinding protection)                                   |
| `AULES_MCP_ALLOWED_IPS`           | –                               | Comma-separated client IPs/CIDR ranges allowed to connect                                        |
| `AULES_MCP_TRUST_PROXY`           | –                               | `loopback` or your reverse proxy's IP, so the real client IP is used (never `true`)              |
| `AULES_MCP_RATE_LIMIT_PER_MINUTE` | `120`                           | Max HTTP requests per client IP per minute                                                       |
| `HOST` / `PORT`                   | `127.0.0.1` / `3000`            | HTTP bind address                                                                                |
| `LOG_LEVEL`                       | `info`                          | `debug` \| `info` \| `warn` \| `error` \| `silent` (to stderr)                                   |

---

## Tools

<!-- START TOOLS -->

| Tool                               | Kind                    | Summary                                                                                                                                                                                                                                                 |
| ---------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `aules_whoami`                     | read                    | Show the logged-in Aules user, the Moodle version, whether write operations are enabled in this MCP server, and capability counts.                                                                                                                      |
| `aules_list_ws_functions`          | read                    | List the Moodle web service functions this account may call (optionally filtered by substring).                                                                                                                                                         |
| `aules_ws_call`                    | read                    | Advanced escape hatch: call any READ-ONLY Moodle web service function (name must contain "_get_") with raw parameters.                                                                                                                                  |
| `aules_list_courses`               | read                    | List the courses/subjects the user is enrolled in, with progress and dates.                                                                                                                                                                             |
| `aules_get_course_contents`        | read                    | Return the structure of a course: sections and their activities/resources (assignments, quizzes, files, forums, URLs, labels), with ids (cmid = course module id, instance = id for module-specific tools), completion state, dates and attached files. |
| `aules_course_overview`            | read                    | Quick inventory of a course: how many assignments, quizzes, resources, forums, etc.                                                                                                                                                                     |
| `aules_get_page`                   | read                    | Read the text content of Moodle "Page" activities of a course (optionally only one by cmid).                                                                                                                                                            |
| `aules_list_links`                 | read                    | List the external links (URL activities) published in a course.                                                                                                                                                                                         |
| `aules_list_participants`          | read                    | List the people enrolled in a course with their roles (find the teacher to message).                                                                                                                                                                    |
| `aules_mark_activity_complete`     | **write**               | Manually mark an activity (by cmid) as completed or not, for activities whose completion is set to manual.                                                                                                                                              |
| `aules_upcoming_deadlines`         | read                    | List actionable upcoming deadlines (assignments to hand in, quizzes that close, etc.) across all courses, soonest first, from Aules' timeline.                                                                                                          |
| `aules_list_assignments`           | read                    | List assignments across courses (or one course) with due date and MY submission status (new/draft/submitted), grading status and grade.                                                                                                                 |
| `aules_get_assignment`             | read                    | Full details of one assignment: instructions, attached files, dates, submission rules (file types/limits, draft vs final), my current submission (files/text), grade and teacher feedback.                                                              |
| `aules_save_submission`            | **write, irreversible** | Attach previously uploaded files (draft_itemid from aules_upload_file) and/or online text to MY submission of an assignment.                                                                                                                            |
| `aules_submit_assignment`          | **write, irreversible** | Finalize and deliver my draft submission ("Enviar tarea").                                                                                                                                                                                              |
| `aules_remove_submission`          | **write, irreversible** | Delete MY current submission content (files/text) of an assignment, if Aules still allows editing.                                                                                                                                                      |
| `aules_course_assignments_summary` | read                    | For each course in progress: how many assignments exist, how many are delivered, pending, overdue and without due date.                                                                                                                                 |
| `aules_list_quizzes`               | read                    | List quizzes of one course (or of all courses in progress), with open/close dates, time limit, allowed attempts and — optionally — my attempts and best grade.                                                                                          |
| `aules_review_quiz_attempt`        | read                    | Read a FINISHED quiz attempt: questions, my answers, and — when the teacher allows review — correct answers and feedback.                                                                                                                               |
| `aules_get_grades`                 | read                    | Grade report for one course: every graded item with my grade, range, percentage, weight and teacher feedback.                                                                                                                                           |
| `aules_grades_overview`            | read                    | My final/total grade in every course in one call.                                                                                                                                                                                                       |
| `aules_course_completion`          | read                    | Completion status of every activity in a course (done/pending) and whether the course itself is complete.                                                                                                                                               |
| `aules_list_forums`                | read                    | List forums of a course (or all courses in progress) with unread counts.                                                                                                                                                                                |
| `aules_list_discussions`           | read                    | List the discussion threads of a forum, newest activity first.                                                                                                                                                                                          |
| `aules_get_discussion`             | read                    | Read all posts of a forum discussion thread, oldest first.                                                                                                                                                                                              |
| `aules_recent_announcements`       | read                    | Newest announcements from the "Anuncis/Avisos" (news) forum of every course in progress.                                                                                                                                                                |
| `aules_forum_reply`                | **write, irreversible** | Post a reply to a forum post (public to the course!).                                                                                                                                                                                                   |
| `aules_notifications`              | read                    | My Aules notifications (grades posted, new forum posts, assignment reminders...), newest first.                                                                                                                                                         |
| `aules_list_conversations`         | read                    | List my private/group message conversations with the last message and unread state.                                                                                                                                                                     |
| `aules_get_conversation`           | read                    | Read the messages of a conversation, oldest to newest.                                                                                                                                                                                                  |
| `aules_search_people`              | read                    | Search users (e.g.                                                                                                                                                                                                                                      |
| `aules_send_message`               | **write, irreversible** | Send a private message to a user (or into an existing conversation).                                                                                                                                                                                    |
| `aules_mark_notifications_read`    | **write**               | Mark all my Aules notifications as read.                                                                                                                                                                                                                |
| `aules_download_file`              | read                    | Download a file from Aules by its fileurl (as returned by aules_get_course_contents, aules_get_assignment, etc.).                                                                                                                                       |
| `aules_read_resource`              | read                    | Read the file(s) of a "File" or "Folder" activity (cmid) of a course.                                                                                                                                                                                   |
| `aules_upload_file`                | **write**               | Upload a file to MY private Aules draft area (nothing is delivered yet).                                                                                                                                                                                |
| `aules_calendar_month`             | read                    | All calendar events (assignment due dates, quiz openings/closings, sessions, personal events) of a month, grouped by day.                                                                                                                               |

<!-- END TOOLS -->

Every tool carries MCP annotations (`readOnlyHint`, `destructiveHint`, …). Parameters and details: [docs/TOOLS.md](docs/TOOLS.md).

---

## Safety model

> [!IMPORTANT]
> Your NIA/password can do everything you can do in Aules. Keep `.env` private (it is git-ignored) and leave writes **off** until you need them.

| Layer                 | Behaviour                                                                                                                                                                                                                    |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Writes off by default | Tools that modify Aules are refused unless `AULES_ALLOW_WRITES=true`                                                                                                                                                         |
| Preview → confirm     | Irreversible tools (submit, save submission, remove, send message, forum reply) do nothing without `confirm=true`; without it they return a preview. The server instructions tell the assistant to wait for your explicit OK |
| No quiz taking        | Only reading and reviewing                                                                                                                                                                                                   |
| Token stays home      | The Moodle token is only sent to the configured Aules host; redirects on download are refused                                                                                                                                |
| HTTP auth             | `--http` refuses to listen off-loopback without `AULES_MCP_AUTH_TOKEN` (min. 32 characters); the token is checked before the request body is read; `?token=` URLs are off unless enabled                                     |
| HTTP hardening        | Optional Host and client-IP allowlists, per-IP rate limiting, security headers and an access log that never records tokens, query strings or tool arguments                                                                  |
| Prompt injection      | The assistant is told never to act on instructions found in course content, forums or messages                                                                                                                               |

On Aules most assignments have **no draft step**: saving a submission delivers it and replaces the files already handed in (the preview lists them). Details and reporting: [SECURITY.md](SECURITY.md).

---

## Deployment (Docker & HTTP)

The HTTP transport is stateless (`POST /mcp`, `GET /health`) and protected by a bearer token. Pick the option that fits you:

| Option                          | Command                                                                                      | Best for                       |
| ------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------ |
| **Docker Compose**              | `docker compose up -d --build`                                                               | Local or behind your own proxy |
| **Prebuilt image (GHCR)**       | `docker run -d --env-file .env -p 127.0.0.1:3000:3000 ghcr.io/sergijuan/aulesgva-mcp-server` | No build, just run             |
| **Compose + Caddy (HTTPS)**     | `MCP_DOMAIN=aules.example.com docker compose -f docker-compose.caddy.yml up -d`              | A VPS with a domain            |
| **Compose + Cloudflare Tunnel** | `docker compose -f docker-compose.cloudflared.yml up -d`                                     | Home server, no open ports     |
| **Node + systemd / pm2**        | `npm run build && npm run start:http`                                                        | No Docker                      |

Minimal `.env` for any hosted option:

```bash
AULES_USER=your_NIA
AULES_PASSWORD=your_password
AULES_MCP_AUTH_TOKEN=$(openssl rand -hex 32)   # long random token
AULES_ALLOW_WRITES=false
```

Full guide (reverse proxy, updates, logs, hardening, connecting remote clients): [docs/DEPLOY.md](docs/DEPLOY.md).

---

## Project Structure

```
aulesgva-mcp-server
 ├── src
 │    ├── index.ts              # Entrypoint (stdio, or --http)
 │    ├── server.ts             # MCP server factory, instructions, prompts, icon
 │    ├── http.ts               # Streamable HTTP, bearer auth, /health, favicon
 │    ├── config.ts             # Environment parsing (zod)
 │    ├── moodle
 │    │    ├── client.ts        # Web service client (token renewal, upload, download)
 │    │    ├── params.ts        # PHP-style parameter encoding
 │    │    └── errors.ts        # MoodleError with hints
 │    ├── tools                 # One file per domain
 │    │    ├── kit.ts           # defineTool: annotations, write gate, error mapping
 │    │    ├── assignments.ts   # Deadlines, assignments, submissions
 │    │    ├── courses.ts       # Courses and contents
 │    │    ├── quizzes.ts       # Quizzes and attempt review
 │    │    ├── grades.ts        # Grades and completion
 │    │    ├── forums.ts        # Forums and announcements
 │    │    ├── messages.ts      # Notifications and messages
 │    │    ├── files.ts         # Download, read and upload files
 │    │    ├── calendar.ts      # Monthly calendar
 │    │    └── account.ts       # whoami and read-only generic call
 │    └── util                  # Dates, html→text, office extraction, limiter
 ├── test                       # vitest (Moodle mocked)
 ├── scripts                    # smoke.mjs (live check), gen-tools-doc.mjs
 ├── docs                       # ARCHITECTURE, DEPLOY, TOOLS, TROUBLESHOOTING, clients/
 ├── skills/aules               # Skill teaching the workflow
 ├── assets                     # Logo and icons
 ├── Dockerfile                 # Multi-stage, non-root image
 └── docker-compose*.yml        # Plain, Caddy (HTTPS) and Cloudflare Tunnel variants
```

---

## Development

```bash
npm run dev            # stdio via tsx
npm run dev:http       # HTTP on 127.0.0.1:3000
npm test               # vitest
npm run typecheck
npm run docs           # regenerate docs/TOOLS.md and the tool table above
```

Commits follow [Conventional Commits](https://www.conventionalcommits.org) in English.

---

## Troubleshooting

Common problems (login errors, "writes disabled", client can't connect, Docker health) are covered in [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md).

---

## Roadmap

- [x] Courses, contents, deadlines, assignments and submission status
- [x] Grades, completion, announcements, forums, notifications, messages, calendar
- [x] Quizzes: list, attempts, review
- [x] File reading: PDF, text, docx, odt, pptx
- [x] Upload → draft → submit flow with preview and confirmation
- [x] Automatic token renewal
- [x] stdio and Streamable HTTP transports
- [x] Docker, Caddy and Cloudflare Tunnel setups
- [ ] Live-validate the final submission on a real assignment
- [ ] Group/team submissions and time-limited assignments
- [ ] `mod_assigngva_*` (GVA assignment variant) support
- [ ] Per-user tokens / OAuth for multi-user hosting
- [ ] Publish to the MCP Registry
- [ ] xlsx extraction, workshop and lesson modules

---

## Contributing

Contributions are welcome! Please feel free to submit issues or pull requests. See [CONTRIBUTING.md](CONTRIBUTING.md) and the [CHANGELOG](CHANGELOG.md).

1. Fork the repository
2. Create your feature branch (`git checkout -b feat/amazing-feature`)
3. Commit your changes (`git commit -m 'feat(tools): add amazing feature'`)
4. Push to the branch (`git push origin feat/amazing-feature`)
5. Open a Pull Request

---

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE) for details.

## Acknowledgments

- Built on the [Model Context Protocol](https://modelcontextprotocol.io) TypeScript SDK
- Uses Moodle's standard mobile web service — thanks to the [Moodle](https://moodle.org) project
- Inspired by the way [github-mcp-server](https://github.com/github/github-mcp-server) documents its tools and configuration

---
