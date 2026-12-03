import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { app } from '../src/index'
import { AUD, fakeD1, keyPair, TEAM, token } from './helpers'

let db: ReturnType<typeof fakeD1>
let env: Env
let auth: string

beforeEach(async () => {
  db = fakeD1()
  env = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, DB: db } as unknown as Env
  auth = await token(await keyPair(), AUD)
})
afterEach(() => vi.unstubAllGlobals())

const get = (path: string) =>
  app.request(path, { headers: { 'Cf-Access-Jwt-Assertion': auth } }, env)

const post = (path: string, form: Record<string, string>) =>
  app.request(
    path,
    {
      method: 'POST',
      // Origin satisfies the csrf() middleware.
      headers: { 'Cf-Access-Jwt-Assertion': auth, Origin: 'http://localhost' },
      body: new URLSearchParams(form),
    },
    env,
  )

const rows = (sql: string) => db.sqlite.prepare(sql).all()

describe('groups', () => {
  it('adds, renames and deactivates a group', async () => {
    expect((await post('/groups', { name: ' Period 3 ' })).status).toBe(303)
    expect(await (await get('/groups')).text()).toContain('value="Period 3"')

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
  beforeEach(() => db.sqlite.exec("INSERT INTO groups (name) VALUES ('Alpha'), ('Beta')"))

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

  it('404s on an unknown student', async () => {
    expect((await get('/students/99')).status).toBe(404)
    const form = { group_id: '1', first_name: 'a', last_name: 'b', parents: 'a@example.com' }
    expect((await post('/students/99', form)).status).toBe(404)
  })
})
