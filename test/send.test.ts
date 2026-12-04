import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { ReportRow } from '../src/db/queries'
import { attendance, parentReport, parentReportText, richText } from '../src/email/templates'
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
    expect(attendance(report)).toBe('5 of 6 days present, 1 late')
    // The case that was reported: 3 on time + 2 late is all 5 days.
    expect(attendance({ days_present: 3, days_absent: 0, days_late: 2 })).toBe(
      '5 of 5 days present, 2 late',
    )
    expect(attendance({ days_present: null, days_absent: null, days_late: 2 })).toBe(
      '2 days present, 2 late',
    )
    expect(attendance({ days_present: 1, days_absent: 0, days_late: 0 })).toBe('1 of 1 day present')
    expect(attendance({ days_present: null, days_absent: 2, days_late: null })).toBe(
      '2 days absent',
    )
    expect(attendance({ days_present: null, days_absent: null, days_late: null })).toBeNull()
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
        'Attendance: 5 of 6 days present, 1 late',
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

const sentTo = () => t.email.send.mock.calls.map(([m]) => (m as { to: unknown }).to)

describe('preview', () => {
  it('shows each email, flags blanks, and sends nothing', async () => {
    const page = await (await t.get('/weeks/1/preview')).text()
    expect(page).toContain('Weekly progress report for Ann — week of Nov 30')
    expect(page).toContain('Parent A1 &lt;a1@example.com&gt;, a2@example.com')
    expect(page).toContain('Missing: days present, grade, note')
    expect(page).toContain('No parent emails')
    expect(page).toContain('Send 3 reports')
    expect(page).toContain('Skipped this week: Dan D')
    expect(t.email.send).not.toHaveBeenCalled()
  })
})

describe('sending', () => {
  it('sends one email per family, records errors, and never sends twice', async () => {
    expect((await t.post('/weeks/1/send', {})).status).toBe(303)
    expect(sentTo()).toEqual([
      [{ name: 'Parent A1', email: 'a1@example.com' }, 'a2@example.com'],
      [{ name: 'Parent B', email: 'b@example.com' }],
    ])
    const ann = t.email.send.mock.calls[0][0] as Record<string, unknown>
    expect(ann).toMatchObject({
      from: { name: 'Test Teacher', email: 'reports@example.com' },
      replyTo: 'teacher@example.com',
      subject: 'Weekly progress report for Ann — week of Nov 30',
    })
    expect(ann).not.toHaveProperty('cc')
    expect(ann).not.toHaveProperty('bcc')
    expect(ann.html).toMatch(/^<!DOCTYPE html><html lang="en"><body>.*Dear Parent A1,/)
    expect(ann.text).toContain('Current grade: A')

    expect(
      t.rows('SELECT student_id, sent_at IS NOT NULL AS sent, send_error FROM reports'),
    ).toEqual([
      { student_id: 1, sent: 1, send_error: null },
      { student_id: 2, sent: 1, send_error: null },
      { student_id: 3, sent: 0, send_error: 'No parent emails for this student' },
      { student_id: 4, sent: 0, send_error: null },
    ])
    expect(t.rows('SELECT status FROM batches')).toEqual([{ status: 'draft' }])

    await t.post('/weeks/1/send', {})
    expect(t.email.send).toHaveBeenCalledTimes(2)
  })

  it('records a failed send and retries one student', async () => {
    t.email.send.mockRejectedValueOnce(new Error('mailbox unavailable'))
    t.db.sqlite.exec("INSERT INTO parents (student_id, email) VALUES (3, 'c@example.com')")
    await t.post('/weeks/1/send', {})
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

  it('404s on an unknown week', async () => {
    expect((await t.get('/weeks/99/preview')).status).toBe(404)
    expect((await t.post('/weeks/99/send', {})).status).toBe(404)
  })
})
