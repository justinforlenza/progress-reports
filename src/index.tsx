import { Hono } from 'hono'
import { csrf } from 'hono/csrf'
import { scheduled } from './cron'
import { batchProgress, listBatches } from './db/queries'
import { weekLabel } from './email/templates'
import { accessAuth } from './middleware/access'
import { renderer } from './renderer'
import { BatchBadge } from './ui'
import { api } from './routes/api'
import { groups } from './routes/groups'
import { history } from './routes/history'
import { message } from './routes/message'
import { students } from './routes/students'
import { weeks } from './routes/weeks'

const app = new Hono<{ Bindings: Env }>()

app.use(accessAuth(), csrf(), renderer)

app.get('/', async (c) => {
  const [batch, ...past] = await listBatches(c.env.DB)
  const progress = batch && (await batchProgress(c.env.DB, batch.id))
  return c.render(
    <main>
      <h1>Dashboard</h1>
      {batch && progress ? (
        <section class="card">
          <div class="row-flex">
            <h2>Week of {weekLabel(batch.week_of)}</h2>
            <BatchBadge status={batch.status} queued={batch.queued} />
          </div>
          <p class="muted">
            {progress.complete} of {progress.total} reports complete, {batch.sent} sent,{' '}
            {batch.skipped} skipped
          </p>
          <progress value={progress.complete} max={progress.total || 1} />
          {batch.queued > 0 ? (
            <div class="row-flex">
              <a class="button primary" href={`/weeks/${batch.id}/preview`}>
                See sending progress
              </a>
              <a class="button" href={`/weeks/${batch.id}`}>
                Open the form
              </a>
            </div>
          ) : (
            <div class="row-flex">
              <a class="button primary" href={`/weeks/${batch.id}`}>
                {batch.status === 'sent' ? 'Open the form' : 'Continue filling in'}
              </a>
              <a class="button" href={`/weeks/${batch.id}/preview`}>
                Preview and send
              </a>
            </div>
          )}
        </section>
      ) : (
        <p>No weekly reports yet. Start the first week below.</p>
      )}
      <div class="cards">
        {past.length > 0 && (
          <section class="card">
            <h2>Recent weeks</h2>
            <ul class="rows">
              {past.slice(0, 3).map((b) => (
                <li>
                  <a class="grow" href={`/weeks/${b.id}`}>
                    Week of {weekLabel(b.week_of)}
                  </a>
                  <span class="muted">
                    {b.sent} of {b.total - b.skipped} sent
                  </span>
                  <BatchBadge status={b.status} queued={b.queued} />
                </li>
              ))}
            </ul>
            <a href="/history">All past weeks</a>
          </section>
        )}
        <section class="card">
          <h2>Start {batch ? 'another' : 'a'} week</h2>
          <form method="post" action="/weeks" class="row-flex">
            <label class="grow">
              Any date in that week
              <input
                type="date"
                name="date"
                required
                value={new Date().toISOString().slice(0, 10)}
              />
            </label>
            <button>Open form</button>
          </form>
        </section>
      </div>
    </main>,
  )
})

app.route('/groups', groups)
app.route('/students', students)
app.route('/weeks', weeks)
app.route('/api', api)
app.route('/history', history)
app.route('/message', message)

export { app }
export { SendReports } from './workflow'

export default {
  fetch: app.fetch,
  scheduled,
} satisfies ExportedHandler<Env>
