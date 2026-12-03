# student-report

Weekly progress reports for one teacher. Hono on Cloudflare Workers with D1, Email Service, Cron Triggers, and Cloudflare Access. The toolchain is [Vite+](https://viteplus.dev) (`vp`).

The build plan lives in [this doc](https://claude.ai/artifact/RRkuGqsDA1dsSAmufvx85u). This repo is at Phase 2 (Roster management).

## Setup

Requires Node `^22.18 || ^24.11 || >=26`.

```sh
npm install
cp .dev.vars.example .dev.vars   # ACCESS_AUD for local dev
npm run db:migrate:local         # create the D1 tables locally
npm run cf-typegen               # regenerate worker-configuration.d.ts after changing wrangler.jsonc
```

## Develop

```sh
npm run dev      # vp dev
npm run check    # vp check: format, lint, type-check
npm test         # vp test
```

Every route sits behind Cloudflare Access in production. `npm run dev` skips the Access check (it keys off Vite's `development` mode, which the production build strips out), so local pages open without a login.

## Deploy

1. `npx wrangler d1 create progress-reports`, then put the id in `wrangler.jsonc`.
2. Set the real domain, sender and vars in `wrangler.jsonc`.
3. `npx wrangler d1 migrations apply progress-reports --remote`
4. `npx wrangler secret put ACCESS_AUD` (the Access application's audience tag)
5. `npm run deploy`
