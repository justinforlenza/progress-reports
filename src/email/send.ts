import {
  claimNext,
  finishBatch,
  getBatch,
  listBatchParents,
  listGroupNotes,
  listReports,
  markError,
  markSent,
  type Batch,
} from '../db/queries'
import { parentReport, parentReportHtml, parentReportText } from './templates'

// Every report in the batch with its recipients and rendered parts (for preview and send).
export async function loadEmails(env: Env, batch: Batch) {
  const [reports, parents, notes] = await Promise.all([
    listReports(env.DB, batch.id),
    listBatchParents(env.DB, batch.id),
    listGroupNotes(env.DB, batch.id),
  ])
  const noteFor = new Map(notes.map((n) => [n.group_id, n.note]))
  return reports.map((report) => {
    const to = parents.filter((p) => p.student_id === report.student_id)
    return {
      report,
      to,
      parts: parentReport({
        report,
        parents: to,
        note: noteFor.get(report.group_id) ?? null,
        weekOf: batch.week_of,
        teacherName: env.TEACHER_NAME,
      }),
    }
  })
}

type Email = Awaited<ReturnType<typeof loadEmails>>[number]

// One message per student, addressed only to that student's parents. The teacher gets a bcc copy
// as proof it went out; never cc/bcc anyone else.
// Sent rows are skipped, so running this twice sends nothing the second time.
// shortcut: marks sent after the send call, so a crash in between could send twice on retry;
// add a claim step if that ever happens.
export async function sendOne(env: Env, batchId: number, e: Email) {
  const { report: r } = e
  if (r.sent_at || r.skip) return
  try {
    if (e.to.length === 0) throw new Error('No parent emails for this student')
    await env.EMAIL.send({
      from: { name: env.TEACHER_NAME, email: env.FROM_EMAIL },
      replyTo: env.TEACHER_EMAIL,
      to: e.to.map((p) => (p.name ? { name: p.name, email: p.email } : p.email)),
      bcc: env.TEACHER_EMAIL,
      subject: e.parts.subject,
      html: await parentReportHtml(e.parts),
      text: parentReportText(e.parts),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await markError(env.DB, batchId, r.student_id, message.slice(0, 500))
    return
  }
  await markSent(env.DB, batchId, r.student_id)
}

export async function sendBatch(env: Env, batch: Batch, studentId?: number) {
  const emails = await loadEmails(env, batch)
  for (const e of emails)
    if (studentId === undefined || e.report.student_id === studentId)
      await sendOne(env, batch.id, e)
  await finishBatch(env.DB, batch.id)
}

// One step of the SendReports workflow: sends the week's next queued report. Returns false once
// nothing is left. Only reports queued by the Send button are ever sent from here.
export async function sendNext(env: Env, batchId: number) {
  const next = await claimNext(env.DB, batchId)
  const batch = next && (await getBatch(env.DB, batchId))
  if (!batch) return false
  await sendBatch(env, batch, next.student_id)
  return true
}
