import { html } from 'hono/html'
import type { ReportRow } from '../db/queries'

export const weekLabel = (weekOf: string) =>
  new Date(`${weekOf}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

// "A", "A and B", "A, B, and C"
const joinAnd = (xs: string[]) =>
  xs.length <= 2 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')}, and ${xs.at(-1)}`

// "Present all 5 days, late twice", "Present 4 of 5 days", "Absent all 5 days"
export const attendance = (r: Pick<ReportRow, 'days_present' | 'days_absent' | 'days_late'>) => {
  // Late days are entered separately from on-time days but still count as present.
  const { days_absent: a, days_late: l } = r
  const p = r.days_present === null && !l ? null : (r.days_present ?? 0) + (l ?? 0)
  const total = (p ?? 0) + (a ?? 0)
  const all = (word: string) => (total === 1 ? `${word} 1 day` : `${word} all ${total} days`)
  const days =
    p !== null && a !== null
      ? a === 0
        ? all('Present')
        : p === 0
          ? all('Absent')
          : `Present ${p} of ${plural(total, 'day')}`
      : p !== null
        ? `Present ${plural(p, 'day')}`
        : a !== null
          ? `Absent ${plural(a, 'day')}`
          : null
  if (!days || total === 0) return null
  const late = !l ? '' : l === 1 ? ', late once' : l === 2 ? ', late twice' : `, late ${l} times`
  return days + late
}

// The class note is a small Markdown subset: **bold**, _italic_ and "- " bullet lines. Everything
// is escaped before those few tags are added, so the result is safe to inject as HTML.
const escape = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)
const inline = (s: string) =>
  escape(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/_(.+?)_/g, '<em>$1</em>')

export const richText = (md: string) => {
  let out = ''
  let list = false
  md.split('\n').forEach((line, i) => {
    const li = line.startsWith('- ')
    if (li && !list) out += '<ul style="margin: 0.25em 0">'
    if (!li && list) out += '</ul>'
    else if (!li && i > 0) out += '<br>'
    out += li ? `<li>${inline(line.slice(2))}</li>` : inline(line)
    list = li
  })
  return list ? out + '</ul>' : out
}

export type ReportEmail = {
  report: ReportRow
  parents: { name: string | null; email: string }[]
  note: string | null
  weekOf: string
  teacherName: string
}

// Both the HTML and plain-text bodies come from these parts, so they always agree.
// Empty fields are left out rather than shown blank.
export const parentReport = ({ report: r, parents, note, weekOf, teacherName }: ReportEmail) => {
  const names = [...new Set(parents.flatMap((p) => (p.name ? [p.name] : [])))]
  // The third element marks a field written in the richText subset.
  const fields: [string, string | null, boolean?][] = [
    ['This week in class', note, true],
    ['Attendance', attendance(r)],
    ['Current grade', r.grade],
    ['Notes', r.anecdotal],
  ]
  return {
    subject: `Weekly progress report for ${r.first_name} — week of ${weekLabel(weekOf)}`,
    greeting: `Dear ${names.length ? joinAnd(names) : 'Parent or Guardian'},`,
    intro: `Here is ${r.first_name}'s progress report for this week.`,
    fields: fields.filter((f): f is [string, string, boolean?] => !!f[1]),
    outro: 'Reply to this email with any questions.',
    signature: teacherName,
  }
}

type Parts = ReturnType<typeof parentReport>

// One SMS.
export const SMS_MAX = 160

// For texts: most accented letters would cut the SMS limit from 160 characters to 70.
export const stripAccents = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '')

// The text message: attendance and grade only. Usually well under SMS_MAX, but a long grade
// can push it over; loadEmails cuts it and flags that.
export const parentReportSms = ({
  report: r,
  weekOf,
  teacherName,
}: Pick<ReportEmail, 'report' | 'weekOf' | 'teacherName'>) => {
  const facts = [attendance(r), r.grade && `Grade: ${r.grade}`].filter(Boolean).join('. ')
  return stripAccents(
    `Weekly progress report for ${r.first_name}, week of ${weekLabel(weekOf)}: ${facts || 'No attendance or grade entered'}. - ${teacherName}`,
  )
}

export const ParentReportBody = ({ parts }: { parts: Parts }) => (
  <div style="font-family: Arial, sans-serif; font-size: 16px; line-height: 1.5; color: #222">
    <p>{parts.greeting}</p>
    <p>{parts.intro}</p>
    {parts.fields.map(([label, value, rich]) =>
      rich ? (
        <div style="margin: 1em 0">
          <strong>{label}:</strong> <span dangerouslySetInnerHTML={{ __html: richText(value) }} />
        </div>
      ) : (
        <p style="white-space: pre-line">
          <strong>{label}:</strong> {value}
        </p>
      ),
    )}
    <p>{parts.outro}</p>
    <p>{parts.signature}</p>
  </div>
)

export const parentReportHtml = async (parts: Parts) =>
  String(
    await html`<!DOCTYPE html>${(
        <html lang="en">
          <body>
            <ParentReportBody parts={parts} />
          </body>
        </html>
      )}`,
  )

export const parentReportText = (parts: Parts) =>
  [
    parts.greeting,
    parts.intro,
    ...parts.fields.map(([label, value]) => `${label}: ${value}`),
    parts.outro,
    parts.signature,
  ].join('\n\n')

// Emails to the teacher only: a few lines and a link to the week's form.
const teacherEmail = async (subject: string, lines: string[], url: string) => ({
  subject,
  text: [...lines, `Open the form: ${url}`].join('\n\n'),
  html: String(
    await html`<!DOCTYPE html>${(
        <html lang="en">
          <body style="font-family: Arial, sans-serif; font-size: 16px; line-height: 1.5">
            {lines.map((l) => (
              <p>{l}</p>
            ))}
            <p>
              <a href={url}>Open the form</a>
            </p>
          </body>
        </html>
      )}`,
  ),
})

type WeekSummary = { weekOf: string; students: number; groups: number; blank: number; url: string }

export const reminderEmail = (w: WeekSummary) =>
  teacherEmail(
    `Weekly progress reports — week of ${weekLabel(w.weekOf)}`,
    [
      `Time to fill in this week's reports for ${plural(w.students, 'student')} in ${plural(w.groups, 'group')}.`,
    ],
    w.url,
  )

export const nudgeEmail = (w: WeekSummary) =>
  teacherEmail(
    `Reminder: reports not sent yet — ${w.blank} of ${w.students} still blank`,
    [
      `This week's progress reports (week of ${weekLabel(w.weekOf)}) haven't been sent yet.`,
      `${w.blank} of ${plural(w.students, 'student')} still need a report.`,
    ],
    w.url,
  )
