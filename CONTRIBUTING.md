# Contributing

Thanks for helping other students get more out of Aules!

## Ground rules

- **Never commit credentials, tokens or real course data** (grades, names, files). Use fake data in tests.
- Anything that writes to Aules must stay behind `AULES_ALLOW_WRITES` and, if irreversible, a `confirm` preview step (see `src/tools/kit.ts`).
- Don't add quiz-taking or anything meant to bypass your centre's rules.

## Setup

```bash
npm install
cp .env.example .env      # only needed for live checks
npm run typecheck && npm test
```

## Adding a tool

1. Add it to the right file in `src/tools/` with `defineTool` (`kind: 'read' | 'write'`, `irreversible: true` when it cannot be undone).
2. Write a clear `description`: the model reads it to decide when to use the tool.
3. Test it in `test/` with a mocked `MoodleClient`.
4. Verify against a real Aules with `node scripts/smoke.mjs <tool> '<json args>'`. For write functions, check parameter names with **non-existent ids** first so nothing executes.
5. `npm run docs` to refresh `docs/TOOLS.md` and the README table.

## Commits and PRs

[Conventional Commits](https://www.conventionalcommits.org) in English: `feat(tools): ...`, `fix(moodle): ...`, `docs: ...`, `test: ...`, `chore: ...`, `ci: ...`.
Keep PRs focused, with tests, and describe how you verified them.
