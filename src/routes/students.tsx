import { Hono } from 'hono'
import { z } from 'zod'
import {
  createStudents,
  getParents,
  getStudent,
  listGroups,
  listParents,
  listStudents,
  updateStudent,
  type Group,
  type Parent,
  type Student,
  type StudentRow,
} from '../db/queries'
import { Close, Dialog, Open } from '../ui'
import { checkbox, formatParent, idParam, name, parentLines, validate } from '../validate'

export const students = new Hono<{ Bindings: Env }>()

const studentForm = z.object({
  group_id: z.coerce.number().int().positive(),
  first_name: name,
  last_name: name,
  parents: parentLines,
})

// Rows pasted from a spreadsheet (tab-separated) or typed as CSV: first, last, then parent cells.
// A parent cell may hold several parents split by ';'.
const bulkForm = z.object({
  group_id: studentForm.shape.group_id,
  rows: z
    .string()
    .transform((s) =>
      s
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
          const [first_name = '', last_name = '', ...rest] = l.split(l.includes('\t') ? '\t' : ',')
          return { first_name, last_name, parents: rest.join('\n').replaceAll(';', '\n') }
        }),
    )
    // shortcut: 200 rows keeps one D1 batch small; split the paste if a roster is ever bigger.
    .pipe(
      z
        .array(z.object({ first_name: name, last_name: name, parents: parentLines }))
        .min(1)
        .max(200),
    ),
})

const GroupSelect = (p: { groups: Group[]; selected?: number }) => (
  <label>
    Class{' '}
    <select name="group_id" required>
      {p.groups.map((g) => (
        <option value={g.id} selected={g.id === p.selected}>
          {g.name}
        </option>
      ))}
    </select>
  </label>
)

const StudentFields = (p: { groups: Group[]; student?: Student; parentLines?: string }) => (
  <>
    <GroupSelect groups={p.groups} selected={p.student?.group_id} />
    <label>
      First name <input name="first_name" required value={p.student?.first_name} />
    </label>
    <label>
      Last name <input name="last_name" required value={p.student?.last_name} />
    </label>
    <label>
      Parents, one per line: email, phone number or both (name optional). Phones get a short text.
      <textarea
        name="parents"
        rows={3}
        required
        placeholder={'Ms. Rivera <rivera@example.com> 555-234-0000\nother.parent@example.com'}
      >
        {p.parentLines}
      </textarea>
    </label>
  </>
)

// The edit form, shared by the pop-up on the list and the student's own page.
const EditStudent = (p: { groups: Group[]; student: Student; parentLines: string }) => (
  <form method="post" action={`/students/${p.student.id}`} class="stack">
    <StudentFields
      groups={p.groups.filter((g) => g.active || g.id === p.student.group_id)}
      student={p.student}
      parentLines={p.parentLines}
    />
    <label>
      <input type="checkbox" name="active" checked={p.student.active === 1} /> Active (uncheck to
      leave them out of new weeks; past reports are kept)
    </label>
    <div class="actions">
      <a class="button" href={`/history/students/${p.student.id}`}>
        Report history
      </a>
      <a class="button" href={`/message?student=${p.student.id}`}>
        Send a message
      </a>
      <button class="primary">Save changes</button>
    </div>
  </form>
)

const StudentItem = (p: { s: StudentRow; parents: Parent[]; showGroup?: boolean }) => {
  const { s } = p
  return (
    <li class={s.active ? undefined : 'inactive'}>
      <span class="name">
        {s.last_name}, {s.first_name}
        {!s.active && ' (inactive)'}
      </span>
      {p.showGroup && <span class="muted">{s.group_name}</span>}
      {p.parents.length ? (
        <span class="muted grow">
          {p.parents.map((x) => formatParent({ ...x, name: null })).join(', ')}
        </span>
      ) : (
        <span class="warning grow">No parent email or phone. Reports cannot be sent.</span>
      )}
      <Open dialog={`s${s.id}`}>Edit</Open>
    </li>
  )
}

students.get('/', async (c) => {
  const [rows, groups, parents] = await Promise.all([
    listStudents(c.env.DB),
    listGroups(c.env.DB),
    listParents(c.env.DB),
  ])
  const parentsOf = Map.groupBy(parents, (p) => p.student_id)
  const of = (s: StudentRow) => parentsOf.get(s.id) ?? []
  const active = groups.filter((g) => g.active)
  const activeIds = new Set(active.map((g) => g.id))
  const current = (s: StudentRow) => s.active === 1 && activeIds.has(s.group_id)
  const byGroup = Map.groupBy(rows.filter(current), (s) => s.group_id)
  const inactive = rows.filter((s) => !current(s))
  const inactiveGroups = groups.filter((g) => !g.active)
  return c.render(
    <main>
      <div class="row-flex">
        <div class="grow">
          <h1>Students</h1>
          <p class="muted">
            {rows.filter(current).length} active students in {active.length} classes
          </p>
        </div>
        {active.length > 0 && (
          <>
            <Open dialog="add-student" class="primary">
              Add student
            </Open>
            <Open dialog="add-many">Add many from a spreadsheet</Open>
          </>
        )}
        <Open dialog="add-group">Add class</Open>
      </div>
      {active.length === 0 && <p>No classes yet. Add a class, then add its students.</p>}
      {active.map((g) => {
        const list = byGroup.get(g.id) ?? []
        return (
          <details class="group" open>
            <summary>
              <h2>{g.name}</h2>
              <span class="muted grow">{list.length} students</span>
              <Open dialog={`g${g.id}`}>Rename or deactivate</Open>
            </summary>
            {list.length === 0 ? (
              <p class="muted">No students in this class yet.</p>
            ) : (
              <ul class="rows">
                {list.map((s) => (
                  <StudentItem s={s} parents={of(s)} />
                ))}
              </ul>
            )}
          </details>
        )
      })}
      {(inactive.length > 0 || inactiveGroups.length > 0) && (
        <details class="group">
          <summary>
            <h2 class="inactive">Inactive</h2>
            <span class="muted grow">
              {inactiveGroups.length} classes, {inactive.length} students. Left out of new weeks;
              past reports are kept.
            </span>
          </summary>
          {inactiveGroups.length > 0 && (
            <div class="row-flex">
              {inactiveGroups.map((g) => (
                <Open dialog={`g${g.id}`}>{g.name}: rename or reactivate</Open>
              ))}
            </div>
          )}
          {inactive.length > 0 && (
            <ul class="rows">
              {inactive.map((s) => (
                <StudentItem s={s} parents={of(s)} showGroup />
              ))}
            </ul>
          )}
        </details>
      )}

      {rows.map((s) => (
        <Dialog id={`s${s.id}`} title={`Edit ${s.first_name} ${s.last_name}`}>
          <EditStudent
            groups={groups}
            student={s}
            parentLines={of(s).map(formatParent).join('\n')}
          />
        </Dialog>
      ))}
      {groups.map((g) => (
        <Dialog id={`g${g.id}`} title={`Edit ${g.name}`}>
          <form method="post" action={`/groups/${g.id}`} class="stack">
            <label>
              Class name <input name="name" value={g.name} required />
            </label>
            <label>
              <input type="checkbox" name="active" checked={g.active === 1} /> Active (uncheck to
              leave this class out of new weeks; past reports are kept)
            </label>
            <div class="actions">
              <Close dialog={`g${g.id}`}>Cancel</Close>
              <button class="primary">Save changes</button>
            </div>
          </form>
        </Dialog>
      ))}
      <Dialog id="add-group" title="Add a class">
        <form method="post" action="/groups" class="stack">
          <label>
            Class name <input name="name" required placeholder="Period 3" />
          </label>
          <div class="actions">
            <Close dialog="add-group">Cancel</Close>
            <button class="primary">Add class</button>
          </div>
        </form>
      </Dialog>
      <Dialog id="add-student" title="Add a student">
        <form method="post" action="/students" class="stack">
          <StudentFields groups={active} />
          <div class="actions">
            <Close dialog="add-student">Cancel</Close>
            <button class="primary">Add student</button>
          </div>
        </form>
      </Dialog>
      <Dialog id="add-many" title="Add many students">
        <form method="post" action="/students/bulk" class="stack">
          <GroupSelect groups={active} />
          <label>
            One student per line: first name, last name, then parent emails or phone numbers. Paste
            straight from a spreadsheet, or separate with commas. No header row. Nothing is saved if
            any line has a problem.
            <textarea
              name="rows"
              rows={8}
              required
              placeholder={
                'Ana,Lopez,Ms. Rivera <rivera@example.com>,other.parent@example.com\nBen,Kim,kim@example.com'
              }
            ></textarea>
          </label>
          <div class="actions">
            <Close dialog="add-many">Cancel</Close>
            <button class="primary">Add students</button>
          </div>
        </form>
      </Dialog>
    </main>,
  )
})

students.post('/', validate('form', studentForm), async (c) => {
  await createStudents(c.env.DB, [c.req.valid('form')])
  return c.redirect('/students', 303)
})

students.post('/bulk', validate('form', bulkForm), async (c) => {
  const { group_id, rows } = c.req.valid('form')
  await createStudents(
    c.env.DB,
    rows.map((r) => ({ group_id, ...r })),
  )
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
    <main>
      <p>
        <a href="/students">Back to students</a>
      </p>
      <section class="card">
        <h1>
          {student.first_name} {student.last_name}
        </h1>
        <EditStudent
          groups={groups}
          student={student}
          parentLines={parents.map(formatParent).join('\n')}
        />
      </section>
    </main>,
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
