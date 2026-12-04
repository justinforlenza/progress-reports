import { Hono } from 'hono'
import { z } from 'zod'
import { batchProgress, saveGroupNote, saveReport } from '../db/queries'
import { checkbox, count, text, validate } from '../validate'

// Autosave endpoints for the weekly form (JSON in, JSON out).
export const api = new Hono<{ Bindings: Env }>()

const id = z.coerce.number().int().positive()

api.patch(
  '/weeks/:id/reports/:studentId',
  validate('param', z.object({ id, studentId: id })),
  validate(
    'json',
    z.object({
      days_present: count,
      days_absent: count,
      days_tardy: count,
      grade: text(50),
      anecdotal: text(2000),
      skip: checkbox,
    }),
  ),
  async (c) => {
    const { id, studentId } = c.req.valid('param')
    if (!(await saveReport(c.env.DB, id, studentId, c.req.valid('json'))))
      return c.text('No unsent report for this student this week', 404)
    return c.json(await batchProgress(c.env.DB, id))
  },
)

api.patch(
  '/weeks/:id/groups/:groupId/note',
  validate('param', z.object({ id, groupId: id })),
  validate('json', z.object({ note: text(2000) })),
  async (c) => {
    const { id, groupId } = c.req.valid('param')
    if (!(await saveGroupNote(c.env.DB, id, groupId, c.req.valid('json').note)))
      return c.text('No such week or group', 404)
    return c.json({})
  },
)
