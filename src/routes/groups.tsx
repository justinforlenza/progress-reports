import { Hono } from 'hono'
import { z } from 'zod'
import { createGroup, listGroups, updateGroup } from '../db/queries'
import { checkbox, idParam, name, validate } from '../validate'

export const groups = new Hono<{ Bindings: Env }>()

groups.get('/', async (c) => {
  const rows = await listGroups(c.env.DB)
  return c.render(
    <>
      <h1>Groups</h1>
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Active</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((g) => (
            <tr>
              <td>
                <input
                  form={`g${g.id}`}
                  name="name"
                  value={g.name}
                  required
                  aria-label="Group name"
                />
              </td>
              <td>
                <input
                  form={`g${g.id}`}
                  type="checkbox"
                  name="active"
                  checked={g.active === 1}
                  aria-label={`${g.name} active`}
                />
              </td>
              <td>
                <form id={`g${g.id}`} method="post" action={`/groups/${g.id}`}>
                  <button>Save</button>
                </form>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2>Add a group</h2>
      <form method="post" action="/groups">
        <label>
          Name <input name="name" required placeholder="Period 3" />
        </label>{' '}
        <button>Add</button>
      </form>
    </>,
  )
})

groups.post('/', validate('form', z.object({ name })), async (c) => {
  await createGroup(c.env.DB, c.req.valid('form').name)
  return c.redirect('/groups', 303)
})

groups.post(
  '/:id',
  validate('param', idParam),
  validate('form', z.object({ name, active: checkbox })),
  async (c) => {
    const { name, active } = c.req.valid('form')
    if (!(await updateGroup(c.env.DB, c.req.valid('param').id, name, active))) return c.notFound()
    return c.redirect('/groups', 303)
  },
)
