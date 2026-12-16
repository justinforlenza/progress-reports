# Weekly Progress Reports — Build Plan

Exported 2026-12-03 from the [build plan doc](https://claude.ai/artifact/RRkuGqsDA1dsSAmufvx85u), which is the source of truth for decisions. Update this copy when that doc changes.

> **Where the repo differs from this plan**
>
> - Toolchain: [Vite+](https://viteplus.dev) (`vp dev/build/test/check`) with `@cloudflare/vite-plugin`, started from Hono's `cloudflare-workers+vite` template. The plan used plain Wrangler and Vitest.
> - `src/renderer.tsx` (Hono `jsxRenderer`) is the shared page shell instead of `src/views/Layout.tsx`.
> - There is no `src/env.ts`. `wrangler types` generates the global `Env` in `worker-configuration.d.ts`.
> - The `send_email` binding sets `allowed_sender_addresses`.
> - Parents can have a phone number as well as, or instead of, an email. Send also texts them a short summary through voip.ms Email to SMS.

## Overview

A single-teacher web app on Cloudflare Workers, built with Hono. Each week it emails me a link, I fill in attendance, one overall grade and a note for every student, and it emails each family their child's report.

**Goals**

- Manage groups, students and parent emails in a web UI.
- Get a weekly email with a link to that week's report form.
- Fill in all students on one page, with drafts saved as I go.
- Preview, then send one separate email per family.
- Keep a history of past reports for each student.

**Non-goals (v1)**

- No parent logins or parent portal. Parents just receive email.
- No other teachers or multi-user accounts.
- No gradebook or SIS integration. Grades are typed in by hand.
- No handling of parent replies. Replies go straight to my school inbox.

## Weekly workflow

The app never emails parents on its own. It reminds me, and reports go out only when I press Send.

1. **Friday cron** creates the week's batch, with an empty report row for each active student, and emails me the form link.
2. **I fill in the form** after a one-time Access login per device. Rows autosave.
3. **Preview** shows every parent email exactly as it will be sent and flags any blank students.
4. **Send** emails each family separately and stamps each report as sent. A failed send is recorded and can be retried for that student alone.
5. **Sunday cron** checks the batch. If it isn't sent, it emails me a nudge with the same link and the count of blank students.

## Stack & Cloudflare setup

Everything is one Worker: Hono handles the pages and API, and the same Worker's `scheduled` handler runs the weekly job.

| Piece                                | Role                                                                                     |
| ------------------------------------ | ---------------------------------------------------------------------------------------- |
| Hono                                 | Router, middleware and server-rendered pages via `hono/jsx` (no separate frontend build) |
| Cloudflare Workers                   | Hosts the app; exports both `fetch` (Hono) and `scheduled` (cron)                        |
| Cron Triggers                        | Fires the weekly batch and the Sunday reminder                                           |
| D1 (SQLite)                          | Groups, students, parents, batches and reports                                           |
| Email Service (`send_email` binding) | Sends the reminder to me and the reports to parents                                      |
| Cloudflare Access                    | Login wall over the whole app; only my email is allowed in                               |
| `@hono/zod-validator` + Zod          | Validates every form post                                                                |

**Prerequisites**

1. A Cloudflare account on the **Workers Paid** plan ($5/month). Email Sending to arbitrary recipients like parents requires it, and it is still in beta ([docs](https://developers.cloudflare.com/email-service/)).
2. A domain using Cloudflare DNS, onboarded to Email Service, for example `reports@yourdomain.com` as the sender ([get started](https://developers.cloudflare.com/email-service/get-started/send-emails/)).
3. A Zero Trust (Access) team, free for one user, with an application covering the Worker's hostname.
4. Node.js and Wrangler installed locally.

**Why Access instead of building login:** the email link goes straight to the week's form, and Access asks for a one-time code sent to my email the first time on each device. No passwords, sessions or token tables to build.

## Data model

Six D1 tables. A report row is unique per batch and student, which is what makes sending safe to retry. The schema is in `migrations/0001_init.sql`.

- **Deactivate, don't delete.** Inactive students drop off new weeks but keep their history.
- **Attendance** is three counts so the email can say "4 of 5 days present, 1 late". A single free-text field works too if you prefer.

## Routes & pages

Server-rendered HTML with plain forms, plus a sprinkle of `fetch` for autosave. Every route sits behind the Access middleware.

| Method     | Path                                  | Purpose                                                                                       |
| ---------- | ------------------------------------- | --------------------------------------------------------------------------------------------- |
| GET        | `/`                                   | Dashboard: this week's batch status, link to the form                                         |
| GET / POST | `/groups`                             | Add a group (GET redirects to `/students`, where groups are managed)                          |
| POST       | `/groups/:id`                         | Rename or deactivate a group                                                                  |
| GET / POST | `/students`                           | List students by group; add a student with one or more parent emails                          |
| GET / POST | `/students/:id`                       | Edit a student, their group and parent emails                                                 |
| GET        | `/weeks/:id`                          | The weekly form: students listed by group, one row each                                       |
| PATCH      | `/api/weeks/:id/reports/:studentId`   | Autosave one student's row (JSON)                                                             |
| PATCH      | `/api/weeks/:id/groups/:groupId/note` | Autosave a group's weekly note                                                                |
| GET        | `/weeks/:id/preview`                  | Rendered parent emails for every student, flagged if incomplete                               |
| POST       | `/weeks/:id/send`                     | Send all unsent, non-skipped reports                                                          |
| POST       | `/weeks/:id/send/:studentId`          | Resend or retry one student                                                                   |
| GET        | `/history`                            | Past batches; drill into any student's reports                                                |
| GET / POST | `/message`                            | Write a one-off email or text (`?student=` fills in the parents); POST shows the confirmation |
| POST       | `/message/send`                       | Send the confirmed one-off message                                                            |
| POST       | `/message/edit`                       | Back to the form with the message kept                                                        |
| POST       | `/weeks`                              | Manually create a batch for a week (backup if cron misses)                                    |

**Weekly form behavior**

- One collapsible section per group, with the group note at the top.
- Each student row has present / absent / late, grade, anecdotal note and a "skip this week" box.
- Fields autosave on blur; a small "Saved" marker confirms it.
- A counter shows "18 of 24 complete". The Send button warns about blanks but still lets me send.

## Email design

Three emails, each sent as both HTML and plain text. The sender is `reports@yourdomain.com`, and reply-to is my school address.

**1. Weekly reminder (to me, Friday)**

```text
Subject: Weekly progress reports — week of Nov 30

Time to fill in this week's reports for 24 students in 3 groups.

Open the form: https://reports.yourdomain.com/weeks/12
```

**2. Nudge (to me, Sunday, only if the batch isn't sent)**

```text
Subject: Reminder: reports not sent yet — 6 of 24 still blank
```

**3. Parent report (one per family)**

```text
Subject: Weekly progress report for Maya — week of Nov 30

Dear Ms. Rivera,

Here is Maya's progress report for this week.

This week in class: We started fractions and equivalent ratios.

Attendance: 4 of 5 days present, 1 late
Current grade: B+ (88%)

Notes: Maya led her group's presentation on Tuesday and asked
great questions. Please encourage her to finish the practice set.

Reply to this email with any questions.

[Teacher name]
```

- Every parent email for a student goes in one message (`to` lists all that student's parents). It never includes another family.
- Empty fields are left out rather than shown blank.
- The templates are `hono/jsx` components, so preview and send render exactly the same HTML.

## Security & privacy

The app holds student records, so the rule is: only I can see them, and each family sees only their own child.

- **Access on everything.** The Access application covers the whole hostname. The Worker also verifies the `Cf-Access-Jwt-Assertion` header in Hono middleware, so a request that bypasses Access (e.g. the `workers.dev` URL) is rejected. Turn off the `workers.dev` route.
- **One family per email.** Never CC or BCC across students. Parents of one student share one message.
- **Restrict the email binding** to the single sender address, so a bug can't send as anything else.
- **Validate input** with Zod on every POST/PATCH; escape all output (`hono/jsx` escapes by default).
- **CSRF:** use Hono's `csrf()` middleware on form posts.
- **No secrets in code.** The teacher email, school name and Access audience tag live in `wrangler.jsonc` vars or Worker secrets.
- **Retention:** decide how long history is kept (e.g. delete batches older than the school year) and check your district's policy on emailing grades.
- **Backups:** D1 Time Travel can restore the database to any point in the last 30 days; export to SQL before each school year rolls over.

## Project structure

Planned layout. Files for later phases get added when their phase is built.

```text
├─ migrations/
│  └─ 0001_init.sql
├─ src/
│  ├─ index.tsx          # Hono app + export { fetch, scheduled }
│  ├─ renderer.tsx       # shared page shell
│  ├─ middleware/
│  │  └─ access.ts       # verify Cf-Access-Jwt-Assertion
│  ├─ routes/
│  │  ├─ groups.tsx
│  │  ├─ students.tsx
│  │  ├─ weeks.tsx       # form, preview, send
│  │  └─ api.ts          # autosave endpoints
│  ├─ db/
│  │  └─ queries.ts      # all SQL in one place
│  ├─ email/
│  │  ├─ templates.tsx   # reminder, nudge, parent report
│  │  └─ send.ts         # sendBatch(), sendOne()
│  └─ cron.ts            # weekly + Sunday handlers
├─ test/
├─ vite.config.ts
└─ wrangler.jsonc
```

Cron runs in UTC (`0 18 * * FRI` = Friday 1 pm Eastern standard time; `0 23 * * SUN` = Sunday 6 pm). Use day names: Cloudflare numbers days 1–7 with 1 = Sunday, so `0` is invalid and `5` is Thursday. Daylight saving shifts the local time by an hour. Pick a time where that doesn't matter, or adjust in March and November.

## Build phases

Five phases, each ending in something I can use. Phase 3 alone is already useful: I could fill the form by hand and copy the emails out.

1. **Foundation** (done, apart from the Cloudflare account setup)
   - Scaffold Hono, create the D1 database, run the migration.
   - Set up the custom domain and the Access application; add the JWT middleware.
   - Done when: the dashboard loads only after Access login.
2. **Roster management**
   - Groups and students pages, with multiple parent emails per student.
   - Done when: every class is entered with parent emails.
3. **Weekly form**
   - Batch creation (`POST /weeks`), the form grouped by group, autosave, group notes, skip box, completion counter.
   - Done when: a full week can be filled in and survives a page reload.
4. **Preview & send**
   - Email templates, preview page, `sendBatch()` that skips already-sent rows and records errors, per-student retry.
   - Done when: a test batch to my own addresses arrives correctly for every student.
5. **Automation & history**
   - Cron handlers for the Friday reminder and Sunday nudge; history page.
   - Done when: the reminder arrives on schedule with a working link.

## Testing, deployment & open questions

**Testing**

- Unit and route tests with `vp test` (Vitest); D1-backed tests may need `@cloudflare/vitest-pool-workers` (untested with Vite+'s Vitest).
- Test the send logic twice in a row: the second run must send nothing.
- Trigger cron locally with `wrangler dev --test-scheduled`, then request `/__scheduled?cron=0+18+*+*+FRI`.
- Before real use, run one full week with every parent email pointed at my own addresses.

**Deployment**: see the README.

**Open questions**

- [ ] Which day and time should the reminder arrive, and in which time zone?
- [ ] Attendance as three counts (present / absent / late) or one free-text field?
- [ ] Should a student with a blank grade or note be skipped automatically, or always sent?
- [ ] Does the district allow grades to be emailed, and is there required wording or a disclaimer?
- [ ] Which domain will send the email, and is it already on Cloudflare DNS?
- [ ] Should I get a copy (BCC to myself) of every parent email for my records?

Sources: [Cloudflare Email Service](https://developers.cloudflare.com/email-service/) · [Email Service: send emails](https://developers.cloudflare.com/email-service/get-started/send-emails/) · [Workers API for email](https://developers.cloudflare.com/email-service/api/send-emails/workers-api/)
