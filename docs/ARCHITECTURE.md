# Architecture & API research

## Why the mobile web service, not scraping

Aules (`https://aules.edu.gva.es/fp`) runs Moodle 5.2.1+ with `enablewebservices=1` and `enablemobilewebservice=1`
(visible without login in `tool_mobile_get_public_config`). `POST /login/token.php` with `service=moodle_mobile_app` returns a token
(MFA does not intervene on this endpoint), and `POST /webservice/rest/server.php` exposes 460 functions to students.
This is the same API the official Moodle app uses: stable, JSON, no HTML parsing.

## Findings worth remembering

- `core_calendar_get_action_events_by_timesort` → `event.instance` is the **course module id (cmid)**, not the assignment instance id.
- `mod_assign_get_assignments` returns many `warnings` for modules the student can't see; ignore them.
- Aules also exposes `mod_assigngva_*` (a GVA variant of assign, with PDF annotation feedback). In this account it returned 0 assignments; standard `mod_assign_*` is what is used. If a course starts using `assigngva`, mirror the assignment tools against those functions.
- Course names carry noise (`Programació'-'1CFSL   1788505300`); `cleanCourseName` normalises them.
- Many slide PDFs are image-only (no text layer) → returned as attachments instead of text.
- Grade strings contain HTML (icons) → stripped.
- Moodle returns errors as HTTP 200 with `{exception, errorcode, message}`; `MoodleClient` maps them to `MoodleError`.
- Params are PHP-style: `courseids[0]=1&options[0][name]=x` (`flattenParams`).

- `mod_assign_remove_submission` takes `assignid` (every other assign function takes `assignmentid`) and returns `{status, warnings}`.
- `core_message_send_instant_messages` reports failures per message (`msgid: -1` + `errormessage`) instead of throwing.
- Many assignments ship their real instructions as a `.docx` attachment (empty `intro`) → office text extraction matters.
- Param names were verified without side effects by calling write functions with non-existent ids: wrong names give `invalidparameter`, right names give a missing-record error.

## Delivering an assignment (Moodle flow)

1. `POST /webservice/upload.php` (multipart: token, filearea=draft, itemid=0|existing, file_1) → `itemid` of a private draft area.
2. `mod_assign_save_submission(assignmentid, plugindata[files_filemanager]=itemid [, plugindata[onlinetext_editor][text,format,itemid]])` → empty array on success.
3. If the assignment uses drafts (`submissiondrafts=1`): `mod_assign_submit_for_grading(assignmentid, acceptsubmissionstatement)`.

## Code layout

```
src/index.ts        entrypoint: stdio or --http
src/config.ts       env parsing (zod)
src/moodle/         client (token, call, upload, download), params encoder, errors
src/tools/          one file per domain; kit.ts = defineTool (annotations, write gate, error mapping)
src/server.ts       McpServer factory, instructions, prompts
src/http.ts         Express Streamable HTTP (stateless) + bearer auth + /health
scripts/            smoke.mjs (live), gen-tools-doc.mjs
test/               vitest (mocked Moodle)
```

## Decisions

- **Stateless HTTP**: new server per request → trivially horizontally scalable, survives restarts; draft-area names are kept in a process-wide map only for previews.
- **Writes gated twice** (env flag + `confirm`) because the tool caller is an LLM that may read hostile text in course content.
- **Single user per deployment**: credentials come from env; multi-user would need per-request tokens (future work).

## Session expiry

Moodle web service tokens eventually expire or get revoked. `MoodleClient.authed()` wraps `call`, `upload` and `download`: on
`invalidtoken`/`expiredtoken`/`requireloginerror` it logs in again with the configured NIA/password and retries the request once,
so the user never sees a "session lost" prompt. Parallel requests share a single re-login. Wrong credentials are never retried (avoids
account lockouts); network errors/5xx on login are retried with backoff. With only `AULES_TOKEN` (no password) expiry is reported clearly.

## Security review (2026-12-15)

- Secrets: `.env` is mode 600 and git-ignored; no secrets in tracked files or logs; `npm audit` clean.
- The token is only sent to the Aules origin + base path; redirects during download are refused.
- HTTP mode: bearer token (constant-time compare, min. 32 characters, checked before the body is parsed), refuses non-loopback binding without it; optional Host/IP allowlists, rate limiting and a secret-free access log.
- Writes: off by default + confirm/preview; prompt-injection guidance in server instructions.
- Residual risks: `?token=` URLs (opt-in) appear in proxy logs; with writes + local files enabled an injected prompt could upload a local file (the compose files force local files off; keep writes off in the cloud).
