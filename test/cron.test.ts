import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { scheduled } from '../src/cron'
import { setup } from './helpers'

let t: Awaited<ReturnType<typeof setup>>
beforeEach(async () => {
  t = await setup()
  t.db.sqlite.exec(`
    INSERT INTO groups (id, name) VALUES (1, 'Alpha');
    INSERT INTO students (id, group_id, first_name, last_name) VALUES
      (1, 1, 'Ann', 'A'), (2, 1, 'Ben', 'B');
    INSERT INTO parents (student_id, email) VALUES (1, 'a@example.com'), (2, 'b@example.com');
  `)
})
afterEach(() => vi.unstubAllGlobals())

const run = (iso: string) =>
  scheduled({ scheduledTime: Date.parse(iso), cron: '', noRetry() {} }, t.env)
const FRIDAY = '2026-12-04T18:00:00Z'
const SUNDAY = '2026-12-06T23:00:00Z'
const sent = () => t.email.send.mock.calls.map(([m]) => m as Record<string, string>)

describe('cron', () => {
  it('Friday creates the week and emails only the teacher a link', async () => {
    await run(FRIDAY)
    expect(t.rows('SELECT week_of FROM batches')).toEqual([{ week_of: '2026-11-30' }])
    expect(sent()).toHaveLength(1)
    expect(sent()[0]).toMatchObject({
      to: 'teacher@example.com',
      subject: 'Weekly progress reports — week of Nov 30',
    })
    expect(sent()[0].text).toBe(
      "Time to fill in this week's reports for 2 students in 1 group.\n\n" +
        'Open the form: https://reports.example.com/weeks/1',
    )
    expect(sent()[0].html).toContain('href="https://reports.example.com/weeks/1"')
  })

  it('Sunday nudges with the blank count while the week is unsent', async () => {
    await run(FRIDAY)
    t.db.sqlite.exec('UPDATE reports SET skip = 1 WHERE student_id = 1')
    await run(SUNDAY)
    expect(sent()[1]).toMatchObject({
      to: 'teacher@example.com',
      subject: 'Reminder: reports not sent yet — 1 of 2 still blank',
    })
    expect(sent()[1].text).toContain('https://reports.example.com/weeks/1')
  })

  it('Sunday stays quiet once the week is sent', async () => {
    await run(FRIDAY)
    t.db.sqlite.exec("UPDATE batches SET status = 'sent'")
    await run(SUNDAY)
    expect(t.email.send).toHaveBeenCalledTimes(1)
  })

  it('Sunday still creates the week if Friday was missed', async () => {
    await run(SUNDAY)
    expect(t.rows('SELECT week_of FROM batches')).toEqual([{ week_of: '2026-11-30' }])
    expect(sent()[0].subject).toBe('Reminder: reports not sent yet — 2 of 2 still blank')
  })
})

describe('history', () => {
  beforeEach(async () => {
    await run(FRIDAY)
    t.db.sqlite.exec(`
      UPDATE reports SET grade = 'B+', days_present = 4, days_absent = 1, sent_at = '2026-12-04'
        WHERE student_id = 1;
      UPDATE reports SET skip = 1 WHERE student_id = 2;
    `)
  })

  it('lists past weeks with sent counts', async () => {
    const page = await (await t.get('/history')).text()
    expect(page).toContain('2026-11-30')
    expect(page).toContain('1 of 1')
  })

  it("shows one student's reports across weeks", async () => {
    const page = await (await t.get('/history/students/1')).text()
    expect(page).toContain('4 of 5 days present')
    expect(page).toContain('B+')
    expect(page).toContain('Sent 2026-12-04 UTC')
    expect(await (await t.get('/history/students/2')).text()).toContain('Skipped')
    expect((await t.get('/history/students/99')).status).toBe(404)
  })
})
