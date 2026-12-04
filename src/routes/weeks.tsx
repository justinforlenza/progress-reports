import { Hono } from 'hono'
import { z } from 'zod'
import { createBatch, getBatch, listGroupNotes, listReports, type ReportRow } from '../db/queries'
import { idParam, validate } from '../validate'

export const weeks = new Hono<{ Bindings: Env }>()

export const weekLabel = (weekOf: string) =>
  new Date(`${weekOf}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })

weeks.post('/', validate('form', z.object({ date: z.iso.date() })), async (c) => {
  const id = await createBatch(c.env.DB, c.req.valid('form').date)
  return c.redirect(`/weeks/${id}`, 303)
})

// Saves a row when a field changes (text fields: on blur). Each form posts its whole row;
// saves for one form are chained so an older save can't land after a newer one.
const autosave = `
const counter = document.getElementById('counter')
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
      if (p.total !== undefined) counter.textContent = p.complete + ' of ' + p.total + ' complete'
      status.textContent = 'Saved'
    } catch (err) {
      status.textContent = 'Not saved: ' + err.message
      status.classList.add('error')
    }
  })
})
`

const ReportForm = ({ batchId, r }: { batchId: number; r: ReportRow }) => {
  const id = `s${r.student_id}`
  return (
    <form class="report" data-autosave={`/api/weeks/${batchId}/reports/${r.student_id}`}>
      <fieldset disabled={!!r.sent_at}>
        <legend>
          {r.first_name} {r.last_name}
          {r.sent_at && ' (sent)'}
        </legend>
        <label>
          Present{' '}
          <input type="number" name="days_present" min="0" max="7" value={r.days_present ?? ''} />
        </label>
        <label>
          Absent{' '}
          <input type="number" name="days_absent" min="0" max="7" value={r.days_absent ?? ''} />
        </label>
        <label>
          Tardy <input type="number" name="days_tardy" min="0" max="7" value={r.days_tardy ?? ''} />
        </label>
        <label>
          Grade <input name="grade" maxlength={50} value={r.grade ?? ''} />
        </label>
        <label class="wide" for={`${id}-note`}>
          Note
        </label>
        <textarea id={`${id}-note`} class="wide" name="anecdotal" rows={2} maxlength={2000}>
          {r.anecdotal ?? ''}
        </textarea>
        <label>
          <input type="checkbox" name="skip" checked={r.skip === 1} /> Skip this week
        </label>
        <span class="saved" role="status"></span>
      </fieldset>
    </form>
  )
}

weeks.get('/:id', validate('param', idParam), async (c) => {
  const { id } = c.req.valid('param')
  const [batch, reports, notes] = await Promise.all([
    getBatch(c.env.DB, id),
    listReports(c.env.DB, id),
    listGroupNotes(c.env.DB, id),
  ])
  if (!batch) return c.notFound()
  const byGroup = Map.groupBy(reports, (r) => r.group_id)
  const noteFor = new Map(notes.map((n) => [n.group_id, n.note]))
  const complete = reports.filter((r) => r.complete).length
  return c.render(
    <>
      <h1>Week of {weekLabel(batch.week_of)}</h1>
      <p id="counter" role="status">
        {complete} of {reports.length} complete
      </p>
      {reports.length === 0 && (
        <p>
          No students in this week. <a href="/students">Add students</a>, then start the week again
          from the dashboard.
        </p>
      )}
      {[...byGroup].map(([groupId, rows]) => (
        <details open>
          <summary>{rows[0].group_name}</summary>
          <form class="group-note" data-autosave={`/api/weeks/${id}/groups/${groupId}/note`}>
            <label>
              This week in class
              <textarea name="note" rows={2} maxlength={2000}>
                {noteFor.get(groupId) ?? ''}
              </textarea>
            </label>
            <span class="saved" role="status"></span>
          </form>
          {rows.map((r) => (
            <ReportForm batchId={id} r={r} />
          ))}
        </details>
      ))}
      <script dangerouslySetInnerHTML={{ __html: autosave }} />
    </>,
  )
})
