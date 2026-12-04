import { html } from 'hono/html'
import type { Parent, ReportRow } from '../db/queries'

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

export const attendance = (r: Pick<ReportRow, 'days_present' | 'days_absent' | 'days_late'>) => {
  const parts = []
  const { days_present: p, days_absent: a, days_late: l } = r
  if (p !== null && a !== null) parts.push(`${p} of ${plural(p + a, 'day')} present`)
  else if (p !== null) parts.push(`${plural(p, 'day')} present`)
  else if (a !== null) parts.push(`${plural(a, 'day')} absent`)
  if (l) parts.push(`${l} late`)
  return parts.join(', ') || null
}

export type ReportEmail = {
  report: ReportRow
  parents: Parent[]
  note: string | null
  weekOf: string
  teacherName: string
}

// Both the HTML and plain-text bodies come from these parts, so they always agree.
// Empty fields are left out rather than shown blank.
export const parentReport = ({ report: r, parents, note, weekOf, teacherName }: ReportEmail) => {
  const names = [...new Set(parents.flatMap((p) => (p.name ? [p.name] : [])))]
  const fields: [string, string | null][] = [
    ['This week in class', note],
    ['Attendance', attendance(r)],
    ['Current grade', r.grade],
    ['Notes', r.anecdotal],
  ]
  return {
    subject: `Weekly progress report for ${r.first_name} — week of ${weekLabel(weekOf)}`,
    greeting: `Dear ${names.length ? joinAnd(names) : 'Parent or Guardian'},`,
    intro: `Here is ${r.first_name}'s progress report for ${r.group_name} this week.`,
    fields: fields.filter((f): f is [string, string] => !!f[1]),
    outro: 'Reply to this email with any questions.',
    signature: teacherName,
  }
}

type Parts = ReturnType<typeof parentReport>

export const ParentReportBody = ({ parts }: { parts: Parts }) => (
  <div style="font-family: Arial, sans-serif; font-size: 16px; line-height: 1.5; color: #222">
    <p>{parts.greeting}</p>
    <p>{parts.intro}</p>
    {parts.fields.map(([label, value]) => (
      <p style="white-space: pre-line">
        <strong>{label}:</strong> {value}
      </p>
    ))}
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
