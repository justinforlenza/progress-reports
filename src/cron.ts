import { createBatch, getBatch, listReports } from './db/queries'
import { nudgeEmail, reminderEmail } from './email/templates'

// Cron only ever emails the teacher. Parent emails go out only from the Send button.
// The Sunday run is the nudge; any other day is the weekly reminder (see wrangler.jsonc).
export async function scheduled(controller: ScheduledController, env: Env) {
  const now = new Date(controller.scheduledTime)
  const nudge = now.getUTCDay() === 0
  // Idempotent, so the nudge also covers a week whose Friday run was missed.
  const id = await createBatch(env.DB, now.toISOString().slice(0, 10))
  const [batch, reports] = await Promise.all([getBatch(env.DB, id), listReports(env.DB, id)])
  if (nudge && batch!.status === 'sent') return
  const week = {
    weekOf: batch!.week_of,
    students: reports.length,
    groups: new Set(reports.map((r) => r.group_id)).size,
    blank: reports.filter((r) => !r.complete).length,
    url: `${env.APP_URL}/weeks/${id}`,
  }
  const email = await (nudge ? nudgeEmail : reminderEmail)(week)
  await env.EMAIL.send({
    from: { name: 'Progress Reports', email: env.FROM_EMAIL },
    to: env.TEACHER_EMAIL,
    ...email,
  })
}
