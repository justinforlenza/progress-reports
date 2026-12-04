import { Hono } from 'hono'
import { csrf } from 'hono/csrf'
import { scheduled } from './cron'
import { latestBatch } from './db/queries'
import { weekLabel } from './email/templates'
import { accessAuth } from './middleware/access'
import { renderer } from './renderer'
import { api } from './routes/api'
import { groups } from './routes/groups'
import { history } from './routes/history'
import { students } from './routes/students'
import { weeks } from './routes/weeks'

const app = new Hono<{ Bindings: Env }>()

app.use(accessAuth(), csrf(), renderer)

app.get('/', async (c) => {
  const batch = await latestBatch(c.env.DB)
  return c.render(
    <>
      <h1>Progress Reports</h1>
      {batch ? (
        <p>
          <a href={`/weeks/${batch.id}`}>Week of {weekLabel(batch.week_of)}</a>: {batch.status}
        </p>
      ) : (
        <p>No weekly batch yet.</p>
      )}
      <form method="post" action="/weeks">
        <label>
          Start the week containing{' '}
          <input type="date" name="date" required value={new Date().toISOString().slice(0, 10)} />
        </label>{' '}
        <button>Open form</button>
      </form>
    </>,
  )
})

app.route('/groups', groups)
app.route('/students', students)
app.route('/weeks', weeks)
app.route('/api', api)
app.route('/history', history)

export { app }

export default {
  fetch: app.fetch,
  scheduled,
} satisfies ExportedHandler<Env>
