# Changelog

All notable changes are documented here. Format based on [Keep a Changelog](https://keepachangelog.com/), versioning follows [SemVer](https://semver.org/).

## [Unreleased]

### Added

- `AULES_HIDE_GENERAL_SECTION` (default on): the "General" section (section 0) of every course and everything in it is removed in the Moodle client, so no tool (including `aules_ws_call` and file downloads) can return it.
- Server icon (the project logo) and website in the MCP `serverInfo`, plus a multi-size `/favicon.ico`, `/icon.png`, `/icon-512.png`, `/apple-touch-icon.png` and a landing page in HTTP mode.
- Docker: hardened image, Compose variants for Caddy (HTTPS) and Cloudflare Tunnel, GHCR publishing workflow and a container smoke test in CI.
- `docs/TROUBLESHOOTING.md` and a full deployment guide (Docker, systemd, nginx/Caddy/Traefik).

### Changed

- Project renamed to `aulesgva-mcp-server`.

- README and docs are now client-agnostic, with setup guides per client in `docs/clients/` (Claude Desktop, Claude Code, ChatGPT, editors, generic).
- Added `mcpName` for the MCP Registry.

## [0.1.0] - 2026-12-15

### Added

- 37 tools: courses, deadlines, assignments (details, status, upload, save, submit, remove), quizzes (list, review), grades, completion, forums and announcements, notifications, messages, calendar, file download/read, read-only `aules_ws_call`.
- 5 MCP prompts and a Claude skill.
- stdio and Streamable HTTP transports with bearer-token auth and Docker support.
- Text extraction for PDF, text, `.docx`, `.odt`, `.pptx`.

### Security

- Writes disabled by default; irreversible tools require a preview and `confirm=true`.
- Automatic, deduplicated token renewal for calls, uploads and downloads; wrong credentials are never retried.
- The token is only sent to the Aules origin; redirects on download are refused.
