import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { ReportRow } from '../src/db/queries'
import { sendNext } from '../src/email/send'
import { SendReports } from '../src/workflow'
import {
  attendance,
  parentReport,
  parentReportSms,
  parentReportText,
  richText,
} from '../src/email/templates'
import { setup } from './helpers'

const report = {
  first_name: 'Ann',
  group_name: 'Alpha',
  days_present: 4,
  days_absent: 1,
  days_late: 1,
  grade: 'B+',
  anecdotal: 'Great week.',
} as ReportRow

describe('parent report template', () => {
  it('describes attendance and leaves out what is blank', () => {
    const att = (
      days_present: number | null,
      days_absent: number | null,
      days_late: number | null,
    ) => attendance({ days_present, days_absent, days_late })
    expect(attendance(report)).toBe('Present 5 of 6 days, late once')
    expect(att(3, 0, 2)).toBe('Present all 5 days, late twice')
    expect(att(0, 5, 0)).toBe('Absent all 5 days')
    expect(att(1, 0, 0)).toBe('Present 1 day')
    expect(att(2, 1, 3)).toBe('Present 5 of 6 days, late 3 times')
    expect(att(null, 2, null)).toBe('Absent 2 days')
    expect(att(null, null, 2)).toBe('Present 2 days, late twice')
    expect(att(0, 0, 0)).toBeNull()
    expect(att(null, null, null)).toBeNull()
  })

  it('fits the text message in one SMS', () => {
    const sms = (r: Partial<ReportRow>) =>
      parentReportSms({
        report: { ...report, ...r },
        weekOf: '2026-11-30',
        teacherName: 'Test Teacher',
      })
    expect(sms({ first_name: 'Martín' })).toBe(
      'Weekly progress report for Martin, week of Nov 30: Present 5 of 6 days, late once. Grade: B+. - Test Teacher',
    )
    expect(sms({ days_present: null, days_absent: null, days_late: null, grade: null })).toBe(
      'Weekly progress report for Ann, week of Nov 30: No attendance or grade entered. - Test Teacher',
    )
  })

  it('renders the class note subset and escapes everything else', () => {
    expect(richText('**Fractions** and _ratios_\n- one\n- <b>two</b>\nDone')).toBe(
      '<strong>Fractions</strong> and <em>ratios</em><ul style="margin: 0.25em 0"><li>one</li>' +
        '<li>&#60;b&#62;two&#60;/b&#62;</li></ul>Done',
    )
    expect(richText('a\nb')).toBe('a<br>b')
  })

  it('renders the email and omits empty fields', () => {
    const parts = parentReport({
      report: { ...report, grade: null },
      parents: [
        { name: 'Parent One', email: 'a@example.com' },
        { name: null, email: 'b@example.com' },
        { name: 'Parent Two', email: 'c@example.com' },
      ],
      note: 'Fractions.',
      weekOf: '2026-11-30',
      teacherName: 'Test Teacher',
    })
    expect(parts.subject).toBe('Weekly progress report for Ann — week of Nov 30')
    expect(parentReportText(parts)).toBe(
      [
        'Dear Parent One and Parent Two,',
        "Here is Ann's progress report for this week.",
        'This week in class: Fractions.',
        'Attendance: Present 5 of 6 days, late once',
        'Notes: Great week.',
        'Reply to this email with any questions.',
        'Test Teacher',
      ].join('\n\n'),
    )
    const unnamed = parentReport({
      report,
      parents: [{ name: null, email: 'b@example.com' }],
      note: null,
      weekOf: '2026-11-30',
      teacherName: 'T',
    })
    expect(unnamed.greeting).toBe('Dear Parent or Guardian,')
    expect(unnamed.fields.map((f) => f[0])).toEqual(['Attendance', 'Current grade', 'Notes'])
  })
})

let t: Awaited<ReturnType<typeof setup>>
beforeEach(async () => {
  t = await setup()
  // Ann has two parents, Ben one, Cat none, Dan is skipped.
  t.db.sqlite.exec(`
    INSERT INTO groups (id, name) VALUES (1, 'Alpha');
    INSERT INTO students (id, group_id, first_name, last_name) VALUES
      (1, 1, 'Ann', 'A'), (2, 1, 'Ben', 'B'), (3, 1, 'Cat', 'C'), (4, 1, 'Dan', 'D');
    INSERT INTO parents (student_id, name, email) VALUES
      (1, 'Parent A1', 'a1@example.com'), (1, NULL, 'a2@example.com'),
      (2, 'Parent B', 'b@example.com'), (4, NULL, 'd@example.com');
  `)
  await t.post('/weeks', { date: '2026-12-03' })
  t.db.sqlite.exec(`
    UPDATE reports SET days_present = 5, days_absent = 0, grade = 'A', anecdotal = 'Good.'
      WHERE student_id = 1;
    UPDATE reports SET skip = 1 WHERE student_id = 4;
  `)
})
afterEach(() => vi.unstubAllGlobals())

// Runs the every-minute cron enough times to empty the queue.
const drain = async () => {
  for (let i = 0; i < 10; i++) await sendNext(t.env, 1)
}
const sentTo = () => t.email.send.mock.calls.map(([m]) => (m as { to: unknown }).to)

describe('preview', () => {
  it('shows each email, flags blanks, and sends nothing', async () => {
    const page = await (await t.get('/weeks/1/preview')).text()
    expect(page).toContain('Weekly progress report for Ann — week of Nov 30')
    expect(page).toContain('Parent A1 &lt;a1@example.com&gt;, a2@example.com')
    expect(page).toContain('Nothing filled in')
    expect(page).toContain('No parent email or phone')
    expect(page).toContain('Send 3 reports')
    expect(page).toContain('Skipped this week: Dan D')
    expect(t.email.send).not.toHaveBeenCalled()
  })
})

describe('sending', () => {
  it('queues on Send and starts the workflow for that week', async () => {
    expect((await t.post('/weeks/1/send', {})).status).toBe(303)
    expect(t.email.send).not.toHaveBeenCalled()
    const workflow = (t.env.SEND_REPORTS as unknown as { create: ReturnType<typeof vi.fn> }).create
    expect(workflow).toHaveBeenCalledWith({ params: { batchId: 1 } })
    expect(t.rows('SELECT student_id FROM reports WHERE queued_at IS NOT NULL')).toEqual([
      { student_id: 1 },
      { student_id: 2 },
      { student_id: 3 },
    ])
    expect(await (await t.get('/weeks/1/preview')).text()).toContain('3 left, about 3 min')
    await sendNext(t.env, 1)
    expect(t.email.send).toHaveBeenCalledTimes(1)
    await sendNext(t.env, 1)
    expect(t.email.send).toHaveBeenCalledTimes(2)
  })

  it('the workflow sends one report, sleeps a minute, and stops when the queue is empty', async () => {
    await t.post('/weeks/1/send', {})
    const log: string[] = []
    const step = {
      do: async (name: string, fn: () => Promise<boolean>) => (log.push(name), fn()),
      sleep: async (name: string, d: string) => void log.push(`${name} ${d}`),
    }
    const wf = new SendReports({} as never, t.env)
    await wf.run({ payload: { batchId: 1 } } as never, step as never)
    // Ann and Ben are sent; Cat has no parents, so her step records an error and sends nothing.
    expect(t.email.send).toHaveBeenCalledTimes(2)
    expect(log).toEqual([
      'send 0',
      'wait 0 1 minute',
      'send 1',
      'wait 1 1 minute',
      'send 2',
      'wait 2 1 minute',
      'send 3',
    ])
  })

  it('unqueues if the workflow cannot start', async () => {
    const create = (t.env.SEND_REPORTS as unknown as { create: ReturnType<typeof vi.fn> }).create
    create.mockRejectedValueOnce(new Error('no workflows'))
    expect((await t.post('/weeks/1/send', {})).status).toBe(500)
    expect(t.rows('SELECT student_id FROM reports WHERE queued_at IS NOT NULL')).toEqual([])
  })

  it('stops sending what is still queued', async () => {
    await t.post('/weeks/1/send', {})
    await sendNext(t.env, 1)
    await t.post('/weeks/1/stop', {})
    await drain()
    expect(t.email.send).toHaveBeenCalledTimes(1)
  })

  it('sends one email per family, records errors, and never sends twice', async () => {
    expect((await t.post('/weeks/1/send', {})).status).toBe(303)
    await drain()
    expect(sentTo()).toEqual([
      [{ name: 'Parent A1', email: 'a1@example.com' }, 'a2@example.com'],
      [{ name: 'Parent B', email: 'b@example.com' }],
    ])
    const ann = t.email.send.mock.calls[0][0] as Record<string, unknown>
    expect(ann).toMatchObject({
      from: { name: 'Test Teacher', email: 'reports@example.com' },
      replyTo: 'teacher@example.com',
      bcc: 'teacher@example.com',
      subject: 'Weekly progress report for Ann — week of Nov 30',
    })
    expect(ann).not.toHaveProperty('cc')
    expect(ann.html).toMatch(/^<!DOCTYPE html><html lang="en"><body>.*Dear Parent A1,/)
    expect(ann.text).toContain('Current grade: A')

    expect(
      t.rows('SELECT student_id, sent_at IS NOT NULL AS sent, send_error FROM reports'),
    ).toEqual([
      { student_id: 1, sent: 1, send_error: null },
      { student_id: 2, sent: 1, send_error: null },
      { student_id: 3, sent: 0, send_error: 'No parent email or phone for this student' },
      { student_id: 4, sent: 0, send_error: null },
    ])
    expect(t.rows('SELECT status FROM batches')).toEqual([{ status: 'draft' }])

    await t.post('/weeks/1/send', {})
    await drain()
    expect(t.email.send).toHaveBeenCalledTimes(2)
  })

  it('records a failed send and retries one student', async () => {
    t.email.send.mockRejectedValueOnce(new Error('mailbox unavailable'))
    t.db.sqlite.exec("INSERT INTO parents (student_id, email) VALUES (3, 'c@example.com')")
    await t.post('/weeks/1/send', {})
    await drain()
    expect(t.rows('SELECT send_error FROM reports WHERE student_id = 1')).toEqual([
      { send_error: 'mailbox unavailable' },
    ])
    expect(await (await t.get('/weeks/1/preview')).text()).toContain('Send failed: mailbox')

    await t.post('/weeks/1/send/1', {})
    expect(t.email.send).toHaveBeenCalledTimes(4)
    expect(sentTo().at(-1)).toEqual([
      { name: 'Parent A1', email: 'a1@example.com' },
      'a2@example.com',
    ])
    expect(
      t.rows('SELECT sent_at IS NOT NULL AS sent, send_error FROM reports WHERE student_id = 1'),
    ).toEqual([{ sent: 1, send_error: null }])
    expect(t.rows('SELECT status, sent_at IS NOT NULL AS sent FROM batches')).toEqual([
      { status: 'sent', sent: 1 },
    ])
    expect(await (await t.get('/weeks/1/preview')).text()).toContain(
      'All reports for this week are sent.',
    )
  })

  it('texts each phone, and a retry sends only what failed', async () => {
    t.db.sqlite.exec(`
      UPDATE parents SET phone = '5552340000' WHERE email = 'a1@example.com';
      INSERT INTO parents (student_id, phone) VALUES (1, '5552340001'), (3, '5552340002');
    `)
    expect(await (await t.get('/weeks/1/preview')).text()).toContain('555-234-0000, 555-234-0001')
    t.email.send.mockResolvedValueOnce({ messageId: 'email' })
    t.email.send.mockRejectedValueOnce(new Error('rejected'))
    await t.post('/weeks/1/send/1', {})
    const text = {
      from: 'reports@example.com',
      to: 'sms@voip.ms',
      text: 'Weekly progress report for Ann, week of Nov 30: Present all 5 days. Grade: A. - Test Teacher',
    }
    expect(t.email.send.mock.calls.slice(1)).toEqual([
      [{ ...text, subject: '5552340000.Az09' }],
      [{ ...text, subject: '5552340001.Az09' }],
    ])
    expect(t.rows('SELECT sent_at, send_error FROM reports WHERE student_id = 1')).toEqual([
      { sent_at: null, send_error: 'Text to 555-234-0000: rejected' },
    ])
    // Part of it went out, so the report can no longer be edited.
    const row = { days_present: '1', days_absent: '', days_late: '', grade: '', anecdotal: '' }
    expect((await t.patch('/api/weeks/1/reports/1', row)).status).toBe(404)

    await t.post('/weeks/1/send/1', {})
    expect(t.email.send).toHaveBeenCalledTimes(4)
    expect(t.email.send.mock.lastCall).toEqual([{ ...text, subject: '5552340000.Az09' }])

    // A phone-only family can be sent a report.
    await t.post('/weeks/1/send/3', {})
    expect(t.email.send).toHaveBeenCalledTimes(5)
    expect(
      t.rows('SELECT student_id FROM reports WHERE sent_at IS NOT NULL AND send_error IS NULL'),
    ).toEqual([{ student_id: 1 }, { student_id: 3 }])
  })

  it('warns when a text is cut off, only for families with a phone', async () => {
    t.db.sqlite.exec("UPDATE students SET first_name = printf('%.100c', 'x') WHERE id IN (1, 2)")
    t.db.sqlite.exec("UPDATE parents SET phone = '5552340000' WHERE student_id = 1")
    const row = { days_present: '5', days_absent: '0', days_late: '2', anecdotal: '' }
    const save = async (id: number) =>
      (await t.patch(`/api/weeks/1/reports/${id}`, { ...row, grade: 'y'.repeat(50) })).json()
    expect(await save(1)).toMatchObject({ smsCut: true })
    expect(await save(2)).toMatchObject({ smsCut: false })
    const form = await (await t.get('/weeks/1')).text()
    expect(form.match(/sms-cut" role="status">/g)).toHaveLength(1)
    expect(await (await t.get('/weeks/1/preview')).text()).toContain('1 with a text over 160')
    await t.post('/weeks/1/send/1', {})
    expect((t.email.send.mock.lastCall![0] as { text: string }).text).toHaveLength(160)
  })

  it('404s on an unknown week', async () => {
    expect((await t.get('/weeks/99/preview')).status).toBe(404)
    expect((await t.post('/weeks/99/send', {})).status).toBe(404)
    await drain()
    expect(t.email.send).not.toHaveBeenCalled()
  })
})
