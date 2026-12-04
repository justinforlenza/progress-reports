import { Hono } from 'hono'
import { z } from 'zod'
import { createGroup, updateGroup } from '../db/queries'
import { checkbox, idParam, name, validate } from '../validate'

export const groups = new Hono<{ Bindings: Env }>()

// Groups are managed from pop-ups on the students page.
groups.get('/', (c) => c.redirect('/students', 301))

groups.post('/', validate('form', z.object({ name })), async (c) => {
  await createGroup(c.env.DB, c.req.valid('form').name)
  return c.redirect('/students', 303)
})

groups.post(
  '/:id',
  validate('param', idParam),
  validate('form', z.object({ name, active: checkbox })),
  async (c) => {
    const { name, active } = c.req.valid('form')
    if (!(await updateGroup(c.env.DB, c.req.valid('param').id, name, active))) return c.notFound()
    return c.redirect('/students', 303)
  },
)
