import { Hono } from 'hono'
import { z } from 'zod'
import {
  createBatch,
  getBatch,
  latestBatch,
  listGroupNotes,
  listReports,
  queueBatch,
  unqueueBatch,
  type ReportRow,
} from '../db/queries'
import { loadEmails, sendBatch } from '../email/send'
import { ParentReportBody, richText, SMS_MAX, weekLabel } from '../email/templates'
import { Close, Dialog, Open } from '../ui'
import { formatParent, formatPhone, idParam, validate } from '../validate'

export const weeks = new Hono<{ Bindings: Env }>()

weeks.post('/', validate('form', z.object({ date: z.iso.date() })), async (c) => {
  const id = await createBatch(c.env.DB, c.req.valid('form').date)
  return c.redirect(`/weeks/${id}`, 303)
})

weeks.get('/latest', async (c) => {
  const batch = await latestBatch(c.env.DB)
  return c.redirect(batch ? `/weeks/${batch.id}` : '/')
})

// Saves a row when a field changes (text fields: on blur). Each form posts its whole row;
// saves for one form are chained so an older save can't land after a newer one.
// After a save the row's badge and the class and week counts are brought up to date. The badge
// rule mirrors COMPLETE in db/queries.ts.
const autosave = `
const counter = document.getElementById('counter')
const bar = document.getElementById('bar')
document.addEventListener('change', (e) => {
  const form = e.target.form
  if (!form || !form.dataset.autosave) return
  const status = form.querySelector('.saved')
  status.textContent = 'Saving…'
  status.classList.remove('error')
  const body = JSON.stringify(Object.fromEntries(new FormData(form)))
  form.pending = (form.pending || Promise.resolve()).then(async () => {
    try {
      const res = await fetch(form.dataset.autosave, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body,
      })
      if (!res.ok) throw new Error(await res.text())
      const p = await res.json()
      status.textContent = 'Saved'
      const row = form.closest('.row')
      if (!row) return
      counter.textContent = p.complete + ' of ' + p.total + ' complete'
      bar.value = p.complete
      row.querySelector('.sms-cut').hidden = !p.smsCut
      const f = form.elements
      const filled = ['days_present', 'days_absent', 'days_late', 'grade', 'anecdotal'].some(
        (n) => f[n].value.trim(),
      )
      const badge = row.querySelector('.badge')
      badge.textContent = f.skip.checked ? 'Skipped' : filled ? 'Complete' : 'Incomplete'
      badge.className = 'badge' + (f.skip.checked ? '' : filled ? ' ok' : ' warn')
      row.dataset.complete = f.skip.checked || filled ? 1 : 0
      const group = row.closest('.group')
      group.querySelector('.count').textContent =
        group.querySelectorAll('.row[data-complete="1"]').length +
        ' of ' + group.querySelectorAll('.row').length + ' complete'
    } catch (err) {
      status.textContent = 'Not saved: ' + err.message
      status.classList.add('error')
    }
  })
})
`

// Rich text editor for the class note. The editable div is turned back into the Markdown subset
// that richText() renders (**bold**, _italic_, "- " bullets) and saved through autosave on blur.
const editor = `
const toMd = (node) => {
  let out = ''
  const nl = () => { if (out && !out.endsWith('\\n')) out += '\\n' }
  for (const n of node.childNodes) {
    if (n.nodeType === Node.TEXT_NODE) { out += n.textContent.replace(/\\n/g, ' '); continue }
    const inner = toMd(n)
    switch (n.nodeName) {
      case 'B': case 'STRONG': out += inner.trim() ? '**' + inner + '**' : inner; break
      case 'I': case 'EM': out += inner.trim() ? '_' + inner + '_' : inner; break
      case 'BR': out += '\\n'; break
      case 'LI': nl(); out += '- ' + inner.replace(/\\n+/g, ' ').trim() + '\\n'; break
      case 'UL': case 'OL': case 'DIV': case 'P': nl(); out += inner; nl(); break
      default: out += inner
    }
  }
  return out
}
for (const ed of document.querySelectorAll('.editor')) {
  const box = ed.querySelector('[contenteditable]')
  const field = ed.querySelector('input')
  box.addEventListener('keydown', (e) => {
    // Plain line breaks outside lists, so lines don't become nested divs.
    if (e.key === 'Enter' && !e.shiftKey && !getSelection().anchorNode?.parentElement?.closest('li')) {
      e.preventDefault()
      document.execCommand('insertLineBreak')
    }
  })
  box.addEventListener('paste', (e) => {
    e.preventDefault()
    document.execCommand('insertText', false, e.clipboardData.getData('text/plain'))
  })
  box.addEventListener('blur', () => {
    const md = toMd(box).replace(/\\n{3,}/g, '\\n\\n').trim()
    if (md === field.value) return
    field.value = md
    field.dispatchEvent(new Event('change', { bubbles: true }))
  })
  for (const b of ed.querySelectorAll('[data-cmd]'))
    b.addEventListener('mousedown', (e) => {
      e.preventDefault() // keep the selection in the box
      document.execCommand(b.dataset.cmd)
    })
}
`

const ReportBadge = ({ r }: { r: ReportRow }) =>
  r.sent_at ? (
    <span class="badge ok">Sent</span>
  ) : r.skip ? (
    <span class="badge">Skipped</span>
  ) : r.complete ? (
    <span class="badge ok">Complete</span>
  ) : (
    <span class="badge warn">Incomplete</span>
  )

// Rows that still need work start open; finished ones start collapsed.
const ReportForm = ({ batchId, r, smsCut }: { batchId: number; r: ReportRow; smsCut: boolean }) => (
  <details class="row" data-complete={r.complete} open={!r.complete && !r.sent_at}>
    <summary>
      <span class="name grow">
        {r.first_name} {r.last_name}
      </span>
      <ReportBadge r={r} />
    </summary>
    <form class="report" data-autosave={`/api/weeks/${batchId}/reports/${r.student_id}`}>
      <fieldset disabled={!!r.locked}>
        <label>
          Days present
          <input type="number" name="days_present" min="0" max="7" value={r.days_present ?? ''} />
        </label>
        <label>
          Days absent
          <input type="number" name="days_absent" min="0" max="7" value={r.days_absent ?? ''} />
        </label>
        <label>
          Days late
          <input type="number" name="days_late" min="0" max="7" value={r.days_late ?? ''} />
        </label>
        <label class="grow">
          Grade <input name="grade" maxlength={50} placeholder="B+ (88%)" value={r.grade ?? ''} />
        </label>
        <label class="wide">
          Note to parents
          <textarea name="anecdotal" rows={2} maxlength={2000}>
            {r.anecdotal ?? ''}
          </textarea>
        </label>
        <label class="grow">
          <input type="checkbox" name="skip" checked={r.skip === 1} /> Skip this student this week
        </label>
        <span class="saved" role="status"></span>
        <p class="warning wide sms-cut" role="status" hidden={!smsCut}>
          The text to parents is over {SMS_MAX} characters, so the end will be cut off. Shorten the
          grade.
        </p>
      </fieldset>
    </form>
  </details>
)

weeks.get('/:id', validate('param', idParam), async (c) => {
  const { id } = c.req.valid('param')
  const [batch, notes, latest] = await Promise.all([
    getBatch(c.env.DB, id),
    listGroupNotes(c.env.DB, id),
    latestBatch(c.env.DB),
  ])
  if (!batch) return c.notFound()
  const emails = await loadEmails(c.env, batch)
  const reports = emails.map((e) => e.report)
  const smsCut = new Set(emails.filter((e) => e.smsCut).map((e) => e.report.student_id))
  const byGroup = Map.groupBy(reports, (r) => r.group_id)
  const noteFor = new Map(notes.map((n) => [n.group_id, n.note]))
  const complete = reports.filter((r) => r.complete).length
  return c.render(
    <>
      <div class="sticky">
        <div class="bar">
          <h1>Week of {weekLabel(batch.week_of)}</h1>
          <div class="grow">
            <p id="counter" class="muted" role="status">
              {complete} of {reports.length} complete
            </p>
            <progress id="bar" value={complete} max={reports.length || 1} />
          </div>
          <a class="button primary" href={`/weeks/${id}/preview`}>
            Preview and send
          </a>
        </div>
      </div>
      <main>
        {reports.length === 0 && (
          <p>
            No students in this week. <a href="/students">Add students</a>, then start the week
            again from the dashboard.
          </p>
        )}
        {[...byGroup].map(([groupId, rows]) => (
          <details class="group" open>
            <summary>
              <h2 class="grow">{rows[0].group_name}</h2>
              <span class="count muted">
                {rows.filter((r) => r.complete).length} of {rows.length} complete
              </span>
            </summary>
            <form class="group-note" data-autosave={`/api/weeks/${id}/groups/${groupId}/note`}>
              <div class="editor">
                <span id={`note-${groupId}`}>
                  This week in class (goes in every {rows[0].group_name} email)
                </span>
                <div class="toolbar" role="toolbar" aria-label="Formatting">
                  <button type="button" data-cmd="bold" aria-label="Bold" title="Bold (Ctrl+B)">
                    <b>B</b>
                  </button>
                  <button
                    type="button"
                    data-cmd="italic"
                    aria-label="Italic"
                    title="Italic (Ctrl+I)"
                  >
                    <i>I</i>
                  </button>
                  <button type="button" data-cmd="insertUnorderedList" aria-label="Bulleted list">
                    • List
                  </button>
                </div>
                <div
                  contenteditable
                  role="textbox"
                  aria-multiline="true"
                  aria-labelledby={`note-${groupId}`}
                  dangerouslySetInnerHTML={{ __html: richText(noteFor.get(groupId) ?? '') }}
                />
                <input type="hidden" name="note" value={noteFor.get(groupId) ?? ''} />
              </div>
              <span class="saved" role="status"></span>
            </form>
            <div class="rows">
              {rows.map((r) => (
                <ReportForm batchId={id} r={r} smsCut={smsCut.has(r.student_id)} />
              ))}
            </div>
          </details>
        ))}
      </main>
      <script dangerouslySetInnerHTML={{ __html: autosave + editor }} />
    </>,
    { nav: latest?.id === id ? undefined : '/history' },
  )
})

weeks.get('/:id/preview', validate('param', idParam), async (c) => {
  const { id } = c.req.valid('param')
  const [batch, latest] = await Promise.all([getBatch(c.env.DB, id), latestBatch(c.env.DB)])
  if (!batch) return c.notFound()
  const emails = (await loadEmails(c.env, batch)).filter((e) => !e.report.skip)
  const skipped = (await listReports(c.env.DB, id)).filter((r) => r.skip)
  const queued = emails.filter((e) => !e.report.sent_at && e.report.queued_at)
  const unsent = emails.filter((e) => !e.report.sent_at && !e.report.queued_at)
  const blank = unsent.filter((e) => !e.report.complete).length
  const cut = unsent.filter((e) => e.smsCut).length
  const noParents = unsent.filter((e) => !e.to.length && !e.phones.length).length
  const send = `Send ${unsent.length} report${unsent.length === 1 ? '' : 's'}`
  return c.render(
    <main>
      <div>
        <a href={`/weeks/${id}`}>Back to the form</a>
        <h1>Preview: week of {weekLabel(batch.week_of)}</h1>
      </div>
      <section class="card row-flex">
        <div class="tiles grow">
          <span class="ok">
            <b>{unsent.length - blank}</b>Ready
          </span>
          <span class="muted">
            <b>{blank}</b>Incomplete
          </span>
          <span class="muted">
            <b>{queued.length}</b>Queued
          </span>
          <span class="muted">
            <b>{emails.length - unsent.length - queued.length}</b>Sent
          </span>
          <span class="muted">
            <b>{skipped.length}</b>Skipped
          </span>
        </div>
        {queued.length > 0 && (
          <form method="post" action={`/weeks/${id}/stop`}>
            <p>
              Sending one a minute: {queued.length} left, about {queued.length} min. Reload to see
              progress.
            </p>
            <button>Stop sending</button>
          </form>
        )}
        {unsent.length > 0 ? (
          <Open dialog="send" class="primary">
            {send}…
          </Open>
        ) : (
          queued.length === 0 && <p>All reports for this week are sent.</p>
        )}
      </section>
      {[...Map.groupBy(emails, (e) => e.report.group_id).values()].map((group) => (
        <details class="group" open>
          <summary>
            <h2 class="grow">{group[0].report.group_name}</h2>
            <span class="muted">{group.length} reports</span>
          </summary>
          <div class="rows">
            {group.map(({ report: r, to, phones, parts, sms, smsCut }) => (
              // Failed sends and students nobody can be emailed about start open.
              <details
                class="email"
                open={!r.sent_at && (!!r.send_error || !(to.length || phones.length))}
              >
                <summary>
                  <span class="name">
                    {r.first_name} {r.last_name}
                  </span>
                  <span class="muted grow">{!r.sent_at && !r.complete && 'Nothing filled in'}</span>
                  {r.sent_at ? (
                    <span class="badge ok">Sent</span>
                  ) : r.queued_at ? (
                    <span class="badge">Queued</span>
                  ) : r.send_error ? (
                    <span class="badge bad">Send failed</span>
                  ) : !(to.length || phones.length) ? (
                    <span class="badge bad">Cannot send</span>
                  ) : r.complete ? (
                    <span class="badge ok">Ready</span>
                  ) : (
                    <span class="badge warn">Incomplete</span>
                  )}
                </summary>
                {r.sent_at ? (
                  <p class="ok">Sent {r.sent_at} UTC</p>
                ) : (
                  r.send_error && <p class="warning">Send failed: {r.send_error}</p>
                )}
                <dl>
                  {phones.length > 0 && (
                    <>
                      <dt>Text to</dt>
                      <dd>{phones.map(formatPhone).join(', ')}</dd>
                      <dt>Text</dt>
                      <dd>
                        {sms}
                        {smsCut && (
                          <p class="warning">
                            Over {SMS_MAX} characters, so the end was cut off. Shorten the grade.
                          </p>
                        )}
                      </dd>
                    </>
                  )}
                  {to.length > 0 && (
                    <>
                      <dt>Email to</dt>
                      <dd>{to.map((p) => formatParent({ ...p, phone: null })).join(', ')}</dd>
                      <dt>Subject</dt>
                      <dd>{parts.subject}</dd>
                    </>
                  )}
                </dl>
                {to.length > 0 ? (
                  <div class="email-body">
                    <ParentReportBody parts={parts} />
                  </div>
                ) : (
                  <p class={phones.length ? 'muted' : 'warning'}>
                    {phones.length
                      ? 'No parent email, so this family gets only the text, without any notes. '
                      : 'No parent email or phone. '}
                    <a href={`/students/${r.student_id}`}>Add one</a>
                  </p>
                )}
                {!r.sent_at && (
                  <form method="post" action={`/weeks/${id}/send/${r.student_id}`}>
                    <button>{r.send_error ? 'Retry' : 'Send'} this report only</button>
                  </form>
                )}
              </details>
            ))}
          </div>
        </details>
      ))}
      {skipped.length > 0 && (
        <p class="muted">
          Skipped this week: {skipped.map((r) => `${r.first_name} ${r.last_name}`).join(', ')}
        </p>
      )}
      <Dialog id="send" title={`${send} to parents?`}>
        <ul>
          <li>{unsent.length - blank} complete</li>
          {blank > 0 && <li>{blank} incomplete: sent with the empty lines left out</li>}
          {cut > 0 && (
            <li class="warning">
              {cut} with a text over {SMS_MAX} characters: the end will be cut off
            </li>
          )}
          {noParents > 0 && (
            <li>{noParents} with no parent email or phone: these will not go out</li>
          )}
          {skipped.length > 0 && <li>{skipped.length} skipped: nothing sent</li>}
        </ul>
        <p class="muted">
          Each family gets one email about their own child, and a short text to each phone number
          listed. Reports go out in the background, one a minute (about {unsent.length} min), so you
          can close this page. You can stop before the last one goes, but reports already sent
          cannot be unsent.
        </p>
        <form
          method="post"
          action={`/weeks/${id}/send`}
          class="actions"
          onsubmit="this.querySelector('.primary').disabled = true"
        >
          <Close dialog="send">Go back</Close>
          <button class="primary">{send}</button>
        </form>
      </Dialog>
    </main>,
    { nav: latest?.id === id ? undefined : '/history' },
  )
})

weeks.post('/:id/send', validate('param', idParam), async (c) => {
  const { id } = c.req.valid('param')
  const batch = await getBatch(c.env.DB, id)
  if (!batch) return c.notFound()
  await queueBatch(c.env.DB, id)
  // If a sender for this week is still running, the two just share the queue (claims are atomic).
  try {
    await c.env.SEND_REPORTS.create({ params: { batchId: id } })
  } catch (err) {
    await unqueueBatch(c.env.DB, id) // otherwise the reports would sit queued with no sender
    throw err
  }
  return c.redirect(`/weeks/${id}/preview`, 303)
})

weeks.post('/:id/stop', validate('param', idParam), async (c) => {
  const { id } = c.req.valid('param')
  await unqueueBatch(c.env.DB, id)
  return c.redirect(`/weeks/${id}/preview`, 303)
})

weeks.post(
  '/:id/send/:studentId',
  validate('param', idParam.extend({ studentId: z.coerce.number().int().positive() })),
  async (c) => {
    const { id, studentId } = c.req.valid('param')
    const batch = await getBatch(c.env.DB, id)
    if (!batch) return c.notFound()
    await sendBatch(c.env, batch, studentId)
    return c.redirect(`/weeks/${id}/preview`, 303)
  },
)
