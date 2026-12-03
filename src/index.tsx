import { Hono } from 'hono'
import { csrf } from 'hono/csrf'
import { accessAuth } from './middleware/access'
import { renderer } from './renderer'

const app = new Hono<{ Bindings: Env }>()

app.use(accessAuth(), csrf(), renderer)

app.get('/', async (c) => {
  const batch = await c.env.DB.prepare(
    'SELECT id, week_of, status FROM batches ORDER BY week_of DESC LIMIT 1',
  ).first<{ id: number; week_of: string; status: string }>()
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

export { app }

export default {
  fetch: app.fetch,
  // Phase 5: Friday reminder and Sunday nudge.
  async scheduled() {},
} satisfies ExportedHandler<Env>
