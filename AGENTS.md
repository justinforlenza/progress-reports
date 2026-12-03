# AGENTS.md

Weekly student progress reports for one teacher. Hono on Cloudflare Workers, with D1, Email Service, Cron Triggers and Cloudflare Access. Read `docs/plan.md` before building a feature. It has the routes, the data model, the email designs and the build phases.

## Commands

The toolchain is Vite+ (`vp`), installed as a project dependency. Run it through the npm scripts or `npm exec -- vp …`. Don't use `npx vp` (it fails).

- `npm run dev`: dev server (`vp dev` with `@cloudflare/vite-plugin`)
- `npm run check`: format, lint and type-check. Run `npm exec -- vp check --fix` to auto-format.
- `npm test`: `vp test` (Vitest). Import test APIs from `vite-plus/test`, not `vitest`.
- `npm run build` / `npm run deploy`
- `npm run db:migrate:local`: apply `migrations/` to the local D1
- `npm run cf-typegen`: regenerate `worker-configuration.d.ts` after any `wrangler.jsonc` change. Never hand-edit that file.

Before you finish, run `npm run check` and `npm test`. Both must pass.

## Layout

- `src/index.tsx`: the Hono app. Also exports `{ fetch, scheduled }` and the named export `app` for tests.
- `src/middleware/access.ts`: verifies the Cloudflare Access JWT on every request.
- `src/renderer.tsx`: shared page shell (`c.render(...)`).
- `migrations/`: D1 schema. Add a new numbered file for each change, and never edit an applied migration.
- `test/`: tests call `app.request(path, init, env)` with a fake `env`.
- Config goes in `vite.config.ts` (test, fmt and lint blocks). Don't add a `vitest.config.ts`.

## Conventions

- Server-rendered `hono/jsx` pages with plain forms. Use `fetch` only for autosave. No frontend framework.
- Validate every POST/PATCH body with Zod via `@hono/zod-validator`.
- Keep SQL in `src/db/queries.ts` once it exists. Always use bound parameters (`.bind()`).
- Style: single quotes, no semicolons, 100-column lines (enforced by `vp check`).

## Rules that protect student data

- Every route stays behind `accessAuth()`. Don't add unauthenticated routes.
- Send one email per student, with only that student's parents in `to`. Never CC or BCC across families.
- Only `FROM_EMAIL` may send (the binding enforces this).
- The app never emails parents automatically. Cron only emails the teacher. Parent emails go out only from an explicit Send action.
- Deactivate students and groups. Don't delete them, because history must survive.
- Sending must be idempotent: skip rows where `sent_at` is set and record `send_error` when a send fails.
- No real student data in tests, fixtures or commits. Secrets go in `.dev.vars` (gitignored) or `wrangler secret`.
