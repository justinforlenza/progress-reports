import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { setup } from './helpers'

let t: Awaited<ReturnType<typeof setup>>
beforeEach(async () => {
  t = await setup()
})
afterEach(() => vi.unstubAllGlobals())

const get = (path: string) => t.get(path)
const post = (path: string, form: Record<string, string>) => t.post(path, form)
const rows = (sql: string) => t.rows(sql)

describe('groups', () => {
  it('adds, renames and deactivates a group', async () => {
    expect((await post('/groups', { name: ' Period 3 ' })).status).toBe(303)
    expect(await (await get('/students')).text()).toContain('value="Period 3"')

    expect((await post('/groups/1', { name: 'Period 4' })).status).toBe(303)
    expect(rows('SELECT name, active FROM groups')).toEqual([{ name: 'Period 4', active: 0 }])

    expect((await post('/groups/1', { name: 'Period 4', active: 'on' })).status).toBe(303)
    expect(rows('SELECT active FROM groups')).toEqual([{ active: 1 }])
  })

  it('rejects a blank name and an unknown id', async () => {
    expect((await post('/groups', { name: '  ' })).status).toBe(400)
    expect((await post('/groups/99', { name: 'x' })).status).toBe(404)
    expect(rows('SELECT * FROM groups')).toEqual([])
  })
})

describe('students', () => {
  beforeEach(() => t.db.sqlite.exec("INSERT INTO groups (name) VALUES ('Alpha'), ('Beta')"))

  it('adds a student with several parents', async () => {
    const res = await post('/students', {
      group_id: '1',
      first_name: 'Test',
      last_name: 'Student',
      parents: 'Parent One <one@example.com>\n\n  two@example.com  ',
    })
    expect(res.status).toBe(303)
    expect(rows('SELECT student_id, name, email FROM parents')).toEqual([
      { student_id: 1, name: 'Parent One', email: 'one@example.com' },
      { student_id: 1, name: null, email: 'two@example.com' },
    ])
    const list = await (await get('/students')).text()
    expect(list).toContain('Student, Test')
    expect(list).toContain('one@example.com, two@example.com')
  })

  it('takes phone numbers with or without an email, and shows them back unchanged', async () => {
    const form = { group_id: '1', first_name: 'Test', last_name: 'Student' }
    const lines = 'P One <one@example.com> 555-234-0000\nP Two <555-234-0001>\n555-234-0002'
    const typed = 'P One <one@example.com> (555) 234-0000\nP Two <+1 555.234.0001>\n15552340002'
    expect((await post('/students', { ...form, parents: typed })).status).toBe(303)
    const saved = [
      { name: 'P One', email: 'one@example.com', phone: '5552340000' },
      { name: 'P Two', email: null, phone: '5552340001' },
      { name: null, email: null, phone: '5552340002' },
    ]
    expect(rows('SELECT name, email, phone FROM parents')).toEqual(saved)
    expect(await (await get('/students/1')).text()).toContain(
      lines.replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
    )
    await post('/students/1', { ...form, parents: lines })
    expect(rows('SELECT name, email, phone FROM parents')).toEqual(saved)
    for (const parents of ['555-1234', 'P One <>', 'a@example.com b@example.com'])
      expect((await post('/students', { ...form, parents })).status).toBe(400)
  })

  it('rejects a bad email without saving anything', async () => {
    const res = await post('/students', {
      group_id: '1',
      first_name: 'Test',
      last_name: 'Student',
      parents: 'ok@example.com\nnot-an-email',
    })
    expect(res.status).toBe(400)
    expect(rows('SELECT * FROM students')).toEqual([])
  })

  it('edits a student, replacing parents and deactivating', async () => {
    await post('/students', {
      group_id: '1',
      first_name: 'Test',
      last_name: 'Student',
      parents: 'Parent One <one@example.com>',
    })
    const edit = await (await get('/students/1')).text()
    expect(edit).toContain('Parent One &lt;one@example.com&gt;')

    const res = await post('/students/1', {
      group_id: '2',
      first_name: 'Test',
      last_name: 'Renamed',
      parents: 'three@example.com',
    })
    expect(res.status).toBe(303)
    expect(rows('SELECT group_id, last_name, active FROM students')).toEqual([
      { group_id: 2, last_name: 'Renamed', active: 0 },
    ])
    expect(rows('SELECT email FROM parents')).toEqual([{ email: 'three@example.com' }])
    expect(await (await get('/students')).text()).toContain('(inactive)')
  })

  it('bulk-adds students from pasted rows', async () => {
    const res = await post('/students/bulk', {
      group_id: '2',
      rows: 'Ann\tOne\tP One <one@example.com>\ttwo@example.com\n\nBo, Two , three@example.com; four@example.com\n',
    })
    expect(res.status).toBe(303)
    expect(rows('SELECT id, group_id, first_name, last_name FROM students')).toEqual([
      { id: 1, group_id: 2, first_name: 'Ann', last_name: 'One' },
      { id: 2, group_id: 2, first_name: 'Bo', last_name: 'Two' },
    ])
    expect(rows('SELECT student_id, name, email FROM parents')).toEqual([
      { student_id: 1, name: 'P One', email: 'one@example.com' },
      { student_id: 1, name: null, email: 'two@example.com' },
      { student_id: 2, name: null, email: 'three@example.com' },
      { student_id: 2, name: null, email: 'four@example.com' },
    ])
  })

  it('rejects a bulk upload with one bad line, saving nothing', async () => {
    const res = await post('/students/bulk', {
      group_id: '1',
      rows: 'Ann,One,one@example.com\nBo,Two',
    })
    expect(res.status).toBe(400)
    expect(await res.text()).toContain('rows.1.parents')
    expect(rows('SELECT * FROM students')).toEqual([])
  })

  it('404s on an unknown student', async () => {
    expect((await get('/students/99')).status).toBe(404)
    const form = { group_id: '1', first_name: 'a', last_name: 'b', parents: 'a@example.com' }
    expect((await post('/students/99', form)).status).toBe(404)
  })
})
