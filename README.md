# student-report

Weekly progress reports for one teacher. Hono on Cloudflare Workers with D1, Email Service, Cron Triggers, and Cloudflare Access. The toolchain is [Vite+](https://viteplus.dev) (`vp`).

The build plan lives in [this doc](https://claude.ai/artifact/RRkuGqsDA1dsSAmufvx85u). All five build phases are in place.

## Setup

Requires Node `^22.18 || ^24.11 || >=26`.

```sh
vp install
cp .dev.vars.example .dev.vars   # secrets for local dev
vpr db:migrate:local         # create the D1 tables locally
vpr cf-typegen               # regenerate worker-configuration.d.ts after changing wrangler.jsonc
```

## Develop

```sh
vp dev      # vp dev
vp check    # vp check: format, lint, type-check
vp test         # vp test
```

Every route sits behind Cloudflare Access in production. `vp dev` skips the Access check (it keys off Vite's `development` mode, which the production build strips out), so local pages open without a login.

To run a cron job locally while `vp dev` is running (the handler uses the current time, so on a Sunday this runs the nudge):

```sh
curl -X POST 'http://localhost:5173/cdn-cgi/local/explorer/api/local/scheduled?worker=progress-reports' \
  -H 'content-type: application/json' -d '{"cron":"0 18 * * FRI"}'
```

Local emails aren't delivered: the dev server log shows each message, with links to its text and HTML.

## Deploy

1. `npx wrangler d1 create progress-reports`, then put the id in `wrangler.jsonc`.
2. Set the real domain, sender and vars in `wrangler.jsonc`.
3. `npx wrangler d1 migrations apply progress-reports --remote`
4. `npx wrangler secret put ACCESS_AUD` (the Access application's audience tag)
5. `npx wrangler secret put VOIPMS_SECURITY_CODE` (see Text messages)
6. `npm run deploy`

## Text messages

Parents with a phone number get a one-SMS summary (attendance and grade) through voip.ms Email to SMS. On the voip.ms number, turn on SMS and Email to SMS, set the allowed email account to `FROM_EMAIL`, and enable the Security Code. voip.ms reports delivery problems on its side only: the app knows the request was emailed, not that the text arrived.
