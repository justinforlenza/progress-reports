import {
  claimNext,
  finishBatch,
  getBatch,
  listBatchParents,
  listDelivered,
  listGroupNotes,
  listReports,
  markDelivered,
  markError,
  markSent,
  type Batch,
} from '../db/queries'
import { formatPhone } from '../validate'
import {
  parentReport,
  parentReportHtml,
  parentReportSms,
  parentReportText,
  SMS_MAX,
} from './templates'

// Every report in the batch with its recipients and rendered parts (for preview and send).
export async function loadEmails(env: Env, batch: Batch) {
  const [reports, parents, notes] = await Promise.all([
    listReports(env.DB, batch.id),
    listBatchParents(env.DB, batch.id),
    listGroupNotes(env.DB, batch.id),
  ])
  const noteFor = new Map(notes.map((n) => [n.group_id, n.note]))
  return reports.map((report) => {
    const family = parents.filter((p) => p.student_id === report.student_id)
    const to = family.flatMap((p) => (p.email ? [{ name: p.name, email: p.email }] : []))
    const phones = [...new Set(family.flatMap((p) => p.phone ?? []))]
    const common = { report, weekOf: batch.week_of, teacherName: env.TEACHER_NAME }
    const sms = parentReportSms(common)
    return {
      report,
      to,
      phones,
      parts: parentReport({ ...common, parents: to, note: noteFor.get(report.group_id) ?? null }),
      sms: sms.slice(0, SMS_MAX),
      smsCut: phones.length > 0 && sms.length > SMS_MAX,
    }
  })
}

type Email = Awaited<ReturnType<typeof loadEmails>>[number]

// voip.ms Email to SMS: the subject is "<number>.<security code>" and the plain-text body is the
// message. It only accepts mail from the address set on the voip.ms number, so that must be
// FROM_EMAIL.
export async function sendText(env: Env, phone: string, text: string) {
  if (!env.VOIPMS_SECURITY_CODE) throw new Error('VOIPMS_SECURITY_CODE is not set')
  await env.EMAIL.send({
    from: env.FROM_EMAIL,
    to: 'sms@voip.ms',
    subject: `${phone}.${env.VOIPMS_SECURITY_CODE}`,
    text,
  })
}

// One email per student, addressed only to that student's parents, plus one text per parent phone.
// The teacher gets a bcc copy of the email as proof it went out; never cc/bcc anyone else.
// Sent rows and recorded deliveries are skipped, so running this twice sends nothing the second
// time. One failure doesn't hold up the rest; the report counts as sent once everything went out.
// shortcut: marks sent after the send call, so a crash in between could send twice on retry;
// add a claim step if that ever happens.
export async function sendOne(env: Env, batchId: number, e: Email) {
  const { report: r } = e
  if (r.sent_at || r.skip) return
  const done = await listDelivered(env.DB, batchId, r.student_id)
  const errors: string[] = []
  const deliver = async (recipient: string, label: string, send: () => Promise<unknown>) => {
    if (done.includes(recipient)) return
    try {
      await send()
    } catch (err) {
      errors.push(label + (err instanceof Error ? err.message : String(err)))
      return
    }
    await markDelivered(env.DB, batchId, r.student_id, recipient)
  }
  if (e.to.length === 0 && e.phones.length === 0)
    errors.push('No parent email or phone for this student')
  if (e.to.length > 0)
    await deliver('email', '', async () =>
      env.EMAIL.send({
        from: { name: env.TEACHER_NAME, email: env.FROM_EMAIL },
        replyTo: env.TEACHER_EMAIL,
        to: e.to.map((p) => (p.name ? { name: p.name, email: p.email } : p.email)),
        bcc: env.TEACHER_EMAIL,
        subject: e.parts.subject,
        html: await parentReportHtml(e.parts),
        text: parentReportText(e.parts),
      }),
    )
  for (const phone of e.phones)
    await deliver(phone, `Text to ${formatPhone(phone)}: `, () => sendText(env, phone, e.sms))
  if (errors.length) await markError(env.DB, batchId, r.student_id, errors.join('; ').slice(0, 500))
  else await markSent(env.DB, batchId, r.student_id)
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
