import { Hono } from 'hono'
import { getStudent, listBatches, studentHistory } from '../db/queries'
import { attendance, weekLabel } from '../email/templates'
import { BatchBadge } from '../ui'
import { idParam, validate } from '../validate'

export const history = new Hono<{ Bindings: Env }>()

history.get('/', async (c) => {
  const batches = await listBatches(c.env.DB)
  return c.render(
    <main>
      <h1>History</h1>
      {batches.length === 0 ? (
        <p>No weeks yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Week of</th>
              <th>Status</th>
              <th>Sent</th>
              <th>Skipped</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {batches.map((b) => (
              <tr>
                <td>
                  <a href={`/weeks/${b.id}`}>{weekLabel(b.week_of)}</a>
                </td>
                <td>
                  <BatchBadge status={b.status} />
                </td>
                <td>
                  {b.sent} of {b.total - b.skipped}
                </td>
                <td>{b.skipped}</td>
                <td>
                  <a href={`/weeks/${b.id}/preview`}>Emails</a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p>
        For one student's reports across weeks, open them from the{' '}
        <a href="/students">students page</a>.
      </p>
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
      <h1>
        {student.first_name} {student.last_name}: report history
      </h1>
      {rows.length === 0 ? (
        <p>No reports yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Week of</th>
              <th>Attendance</th>
              <th>Grade</th>
              <th>Notes</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr>
                <td>
                  <a href={`/weeks/${r.batch_id}`}>{weekLabel(r.week_of)}</a>
                </td>
                <td>{attendance(r)}</td>
                <td>{r.grade}</td>
                <td style="white-space: pre-line">{r.anecdotal}</td>
                <td>
                  {r.skip
                    ? 'Skipped'
                    : r.sent_at
                      ? `Sent ${r.sent_at} UTC`
                      : r.send_error
                        ? `Failed: ${r.send_error}`
                        : 'Not sent'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p>
        <a href={`/students/${id}`}>Edit student</a>
      </p>
    </main>,
  )
})
