import { Hono } from 'hono'
import { getStudent, listBatches, studentHistory } from '../db/queries'
import { attendance, weekLabel } from '../email/templates'
import { BatchBadge } from '../ui'
import { idParam, validate } from '../validate'

export const history = new Hono<{ Bindings: Env }>()

const monthLabel = (weekOf: string) =>
  new Date(`${weekOf}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })

history.get('/', async (c) => {
  const batches = await listBatches(c.env.DB)
  const months = [...Map.groupBy(batches, (b) => monthLabel(b.week_of))]
  return c.render(
    <main>
      <div>
        <h1>History</h1>
        <p class="muted">
          Every week, newest first. For one student's reports across weeks, open them from the{' '}
          <a href="/students">students page</a>.
        </p>
      </div>
      {batches.length === 0 && <p>No weeks yet.</p>}
      {months.map(([month, weeks], i) => (
        // The newest month starts open; older ones start collapsed.
        <details class="group" open={i === 0}>
          <summary>
            <h2 class="grow">{month}</h2>
            <span class="muted">
              {weeks.length} week{weeks.length === 1 ? '' : 's'}
            </span>
          </summary>
          <ul class="rows">
            {weeks.map((b) => (
              <li>
                <a class="name" href={`/weeks/${b.id}`}>
                  Week of {weekLabel(b.week_of)}
                </a>
                <span class="muted grow">
                  {b.sent} of {b.total - b.skipped} sent
                  {b.skipped > 0 && `, ${b.skipped} skipped`}
                </span>
                <BatchBadge status={b.status} queued={b.queued} />
                <a class="button" href={`/weeks/${b.id}/preview`}>
                  Emails
                </a>
              </li>
            ))}
          </ul>
        </details>
      ))}
    </main>,
  )
})

history.get('/students/:id', validate('param', idParam), async (c) => {
  const { id } = c.req.valid('param')
  const [student, rows] = await Promise.all([
    getStudent(c.env.DB, id),
    studentHistory(c.env.DB, id),
  ])
  if (!student) return c.notFound()
  return c.render(
    <main>
      <div>
        <a href="/students">Back to students</a>
        <h1>
          {student.first_name} {student.last_name}: report history
        </h1>
      </div>
      {rows.length === 0 ? (
        <p>No reports yet.</p>
      ) : (
        <div class="card">
          <div class="rows">
            {rows.map((r) => (
              <details>
                <summary>
                  <span class="name">Week of {weekLabel(r.week_of)}</span>
                  <span class="muted grow">
                    {[attendance(r), r.grade].filter(Boolean).join(' · ')}
                  </span>
                  {r.skip ? (
                    <span class="badge">Skipped</span>
                  ) : r.sent_at ? (
                    <span class="badge ok">Sent</span>
                  ) : r.send_error ? (
                    <span class="badge bad">Send failed</span>
                  ) : (
                    <span class="badge warn">Not sent</span>
                  )}
                </summary>
                <p style="white-space: pre-line">{r.anecdotal ?? 'No note written.'}</p>
                {r.sent_at && <p class="ok">Sent {r.sent_at} UTC</p>}
                {r.send_error && !r.sent_at && <p class="warning">Failed: {r.send_error}</p>}
                <p>
                  <a href={`/weeks/${r.batch_id}`}>Open this week's form</a>
                </p>
              </details>
            ))}
          </div>
        </div>
      )}
      <p>
        <a href={`/students/${id}`}>Edit student</a>
      </p>
    </main>,
  )
})
