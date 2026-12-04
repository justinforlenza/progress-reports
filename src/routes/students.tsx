import { Hono } from 'hono'
import { z } from 'zod'
import {
  createStudent,
  getParents,
  getStudent,
  listGroups,
  listStudents,
  updateStudent,
  type Group,
  type Parent,
  type Student,
} from '../db/queries'
import { checkbox, formatParent, idParam, name, parentLines, validate } from '../validate'

export const students = new Hono<{ Bindings: Env }>()

const studentForm = z.object({
  group_id: z.coerce.number().int().positive(),
  first_name: name,
  last_name: name,
  parents: parentLines,
})

const StudentFields = (p: { groups: Group[]; student?: Student; parents?: Parent[] }) => (
  <>
    <label>
      Group{' '}
      <select name="group_id" required>
        {p.groups.map((g) => (
          <option value={g.id} selected={g.id === p.student?.group_id}>
            {g.name}
          </option>
        ))}
      </select>
    </label>
    <label>
      First name <input name="first_name" required value={p.student?.first_name} />
    </label>
    <label>
      Last name <input name="last_name" required value={p.student?.last_name} />
    </label>
    <label>
      Parent emails, one per line (name optional)
      <textarea
        name="parents"
        rows={3}
        required
        placeholder={'Ms. Rivera <rivera@example.com>\nother.parent@example.com'}
      >
        {p.parents?.map(formatParent).join('\n')}
      </textarea>
    </label>
  </>
)

students.get('/', async (c) => {
  const [rows, groups] = await Promise.all([listStudents(c.env.DB), listGroups(c.env.DB)])
  const active = groups.filter((g) => g.active)
  return c.render(
    <>
      <h1>Students</h1>
      {rows.length === 0 ? (
        <p>No students yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Group</th>
              <th>Student</th>
              <th>Parent emails</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr class={s.active ? undefined : 'inactive'}>
                <td>{s.group_name}</td>
                <td>
                  <a href={`/students/${s.id}`}>
                    {s.last_name}, {s.first_name}
                  </a>
                  {!s.active && ' (inactive)'}
                </td>
                <td>{s.emails}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h2>Add a student</h2>
      {active.length === 0 ? (
        <p>
          <a href="/groups">Add a group</a> first.
        </p>
      ) : (
        <form method="post" action="/students" class="stack">
          <StudentFields groups={active} />
          <button>Add student</button>
        </form>
      )}
    </>,
  )
})

students.post('/', validate('form', studentForm), async (c) => {
  await createStudent(c.env.DB, c.req.valid('form'))
  return c.redirect('/students', 303)
})

students.get('/:id', validate('param', idParam), async (c) => {
  const { id } = c.req.valid('param')
  const [student, parents, groups] = await Promise.all([
    getStudent(c.env.DB, id),
    getParents(c.env.DB, id),
    listGroups(c.env.DB),
  ])
  if (!student) return c.notFound()
  return c.render(
    <>
      <h1>
        {student.first_name} {student.last_name}
      </h1>
      <form method="post" action={`/students/${id}`} class="stack">
        <StudentFields
          groups={groups.filter((g) => g.active || g.id === student.group_id)}
          student={student}
          parents={parents}
        />
        <label>
          <input type="checkbox" name="active" checked={student.active === 1} /> Active (uncheck to
          leave them out of new weeks; past reports are kept)
        </label>
        <button>Save</button>
      </form>
      <p>
        <a href={`/history/students/${id}`}>Report history</a> ·{' '}
        <a href="/students">Back to students</a>
      </p>
    </>,
  )
})

students.post(
  '/:id',
  validate('param', idParam),
  validate('form', studentForm.extend({ active: checkbox })),
  async (c) => {
    const { id } = c.req.valid('param')
    if (!(await getStudent(c.env.DB, id))) return c.notFound()
    await updateStudent(c.env.DB, id, c.req.valid('form'))
    return c.redirect('/students', 303)
  },
)
