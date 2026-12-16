import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { setup } from './helpers'

let t: Awaited<ReturnType<typeof setup>>
beforeEach(async () => {
  t = await setup()
  // Alpha: two active students and one inactive. Beta is an inactive group.
  t.db.sqlite.exec(`
    INSERT INTO groups (id, name, active) VALUES (1, 'Alpha', 1), (2, 'Beta', 0);
    INSERT INTO students (id, group_id, first_name, last_name, active) VALUES
      (1, 1, 'Ann', 'A', 1), (2, 1, 'Ben', 'B', 1), (3, 1, 'Cat', 'C', 0), (4, 2, 'Dan', 'D', 1);
  `)
})
afterEach(() => vi.unstubAllGlobals())

const row = {
  days_present: '4',
  days_absent: '1',
  days_late: '',
  grade: ' B+ ',
  anecdotal: 'Good week.',
}

describe('POST /weeks', () => {
  it('creates the batch for that Monday with a row per active student', async () => {
    const res = await t.post('/weeks', { date: '2026-12-03' })
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe('/weeks/1')
    expect(t.rows('SELECT week_of FROM batches')).toEqual([{ week_of: '2026-11-30' }])
    expect(t.rows('SELECT student_id FROM reports')).toEqual([{ student_id: 1 }, { student_id: 2 }])
  })

  it('is idempotent and picks up newly active students', async () => {
    await t.post('/weeks', { date: '2026-11-30' })
    t.db.sqlite.exec('UPDATE students SET active = 1 WHERE id = 3')
    const res = await t.post('/weeks', { date: '2026-12-06' }) // Sunday, same week
    expect(res.headers.get('location')).toBe('/weeks/1')
    expect(t.rows('SELECT count(*) AS n FROM batches')).toEqual([{ n: 1 }])
    expect(t.rows('SELECT count(*) AS n FROM reports')).toEqual([{ n: 3 }])
  })

  it('rejects a bad date', async () => {
    expect((await t.post('/weeks', { date: '2026-13-01' })).status).toBe(400)
  })
})

describe('weekly form', () => {
  beforeEach(() => t.post('/weeks', { date: '2026-12-03' }))

  it('autosaves a row, returns progress and survives a reload', async () => {
    const res = await t.patch('/api/weeks/1/reports/1', row)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ complete: 1, total: 2, smsCut: false })
    expect(
      t.rows('SELECT days_present, days_late, grade, skip FROM reports WHERE student_id = 1'),
    ).toEqual([{ days_present: 4, days_late: null, grade: 'B+', skip: 0 }])

    const page = await (await t.get('/weeks/1')).text()
    expect(page).toContain('Week of Nov 30')
    expect(page).toContain('1 of 2 complete')
    expect(page).toContain('value="B+"')
    expect(page).toContain('Good week.')
  })

  it('counts a row with any one field filled in as complete', async () => {
    const blank = { ...row, days_present: '', days_absent: '', grade: '', anecdotal: '' }
    expect(await (await t.patch('/api/weeks/1/reports/2', blank)).json()).toEqual({
      complete: 0,
      smsCut: false,
      total: 2,
    })
    for (const filled of [{ days_late: '1' }, { grade: 'A' }, { anecdotal: 'Hi' }]) {
      const res = await t.patch('/api/weeks/1/reports/2', { ...blank, ...filled })
      expect(await res.json()).toEqual({ complete: 1, total: 2, smsCut: false })
    }
  })

  it('counts a skipped row as complete', async () => {
    const blank = { ...row, days_present: '', grade: '', anecdotal: '' }
    const res = await t.patch('/api/weeks/1/reports/2', { ...blank, skip: 'on' })
    expect(await res.json()).toEqual({ complete: 1, total: 2, smsCut: false })
  })

  it('rejects bad values, unknown students and sent rows', async () => {
    expect((await t.patch('/api/weeks/1/reports/1', { ...row, days_present: '9' })).status).toBe(
      400,
    )
    expect((await t.patch('/api/weeks/1/reports/1', { ...row, days_absent: 'x' })).status).toBe(400)
    expect((await t.patch('/api/weeks/1/reports/3', row)).status).toBe(404)
    t.db.sqlite.exec("UPDATE reports SET sent_at = 'now' WHERE student_id = 1")
    expect((await t.patch('/api/weeks/1/reports/1', row)).status).toBe(404)
    expect(t.rows('SELECT grade FROM reports WHERE student_id = 1')).toEqual([{ grade: null }])
  })

  it('saves and updates a group note', async () => {
    expect((await t.patch('/api/weeks/1/groups/1/note', { note: 'Fractions' })).status).toBe(200)
    expect((await t.patch('/api/weeks/1/groups/1/note', { note: 'Ratios' })).status).toBe(200)
    expect(t.rows('SELECT note FROM group_notes')).toEqual([{ note: 'Ratios' }])
    expect(await (await t.get('/weeks/1')).text()).toContain('Ratios')
    expect((await t.patch('/api/weeks/1/groups/99/note', { note: 'x' })).status).toBe(404)
    expect((await t.patch('/api/weeks/99/groups/1/note', { note: 'x' })).status).toBe(404)
  })

  it('sends "This week" in the nav to the newest week', async () => {
    expect((await t.get('/weeks/latest')).headers.get('location')).toBe('/weeks/1')
  })

  it('marks an older week as History in the nav', async () => {
    await t.post('/weeks', { date: '2026-12-10' })
    const current = 'aria-current="page">'
    expect(await (await t.get('/weeks/1')).text()).toContain(`${current}History`)
    expect(await (await t.get('/weeks/1/preview')).text()).toContain(`${current}History`)
    expect(await (await t.get('/weeks/2')).text()).toContain(`${current}This week`)
  })

  it('404s on an unknown week', async () => {
    expect((await t.get('/weeks/99')).status).toBe(404)
  })
})

describe('dashboard', () => {
  it('links to sending progress while a week is queued', async () => {
    await t.post('/weeks', { date: '2026-12-03' })
    expect(await (await t.get('/')).text()).not.toContain('See sending progress')
    t.db.sqlite.exec("UPDATE reports SET queued_at = datetime('now')")
    const html = await (await t.get('/')).text()
    expect(html).toContain('href="/weeks/1/preview">See sending progress')
    expect(html).toContain('Sending')
  })
})
