import { Hono } from 'hono'
import { csrf } from 'hono/csrf'
import { latestBatch } from './db/queries'
import { accessAuth } from './middleware/access'
import { renderer } from './renderer'
import { groups } from './routes/groups'
import { students } from './routes/students'

const app = new Hono<{ Bindings: Env }>()

app.use(accessAuth(), csrf(), renderer)

app.get('/', async (c) => {
  const batch = await latestBatch(c.env.DB)
  return c.render(
    <>
      <h1>Progress Reports</h1>
      {batch ? (
        <p>
          Week of {batch.week_of}: {batch.status}
        </p>
      ) : (
        <p>No weekly batch yet.</p>
      )}
    </>,
  )
})

app.route('/groups', groups)
app.route('/students', students)

export { app }

export default {
  fetch: app.fetch,
  // Phase 5: Friday reminder and Sunday nudge.
  async scheduled() {},
} satisfies ExportedHandler<Env>
