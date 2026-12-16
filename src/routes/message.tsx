import { Hono } from 'hono'
import { z } from 'zod'
import { getParents } from '../db/queries'
import { sendText } from '../email/send'
import { SMS_MAX, stripAccents } from '../email/templates'
import { formatParent, formatPhone, parentLines, validate } from '../validate'

// One-off messages typed by the teacher, e.g. to try out texting or reach one family.
export const message = new Hono<{ Bindings: Env }>()

const messageForm = z
  .object({
    to: parentLines.refine((to) => to.length <= 10, 'at most 10 lines'),
    subject: z.string().trim().min(1).max(200),
    message: z
      .string()
      .trim()
      .min(1)
      .max(5000)
      .transform((s) => s.replaceAll('\r\n', '\n')),
  })
  .refine((f) => !f.to.some((p) => p.phone) || stripAccents(f.message).length <= SMS_MAX, {
    path: ['message'],
    message: `a text can be at most ${SMS_MAX} characters; shorten it or remove the phone numbers`,
  })

type Values = { to: string; subject: string; message?: string }

// One message per address and phone: the people listed may be from different families.
const recipients = (to: z.output<typeof messageForm>['to']) => ({
  emails: [...new Set(to.flatMap((p) => p.email ?? []))],
  phones: [...new Set(to.flatMap((p) => p.phone ?? []))],
})

// Live character count; the same rule as messageForm.
const counter = `
const box = document.querySelector('[name=message]')
const count = document.getElementById('count')
const warn = document.getElementById('too-long')
const update = () => {
  const n = box.value.trim().normalize('NFD').replace(/\\p{M}/gu, '').length
  count.textContent = n + ' of ${SMS_MAX} characters for a text'
  warn.hidden = n <= ${SMS_MAX}
}
box.addEventListener('input', update)
addEventListener('pageshow', update)
update()
`

const MessagePage = (p: { values: Values; sent?: boolean; errors?: string[] }) => (
  <main>
    <h1>Send a message</h1>
    {p.sent && (
      <p class="ok" role="status">
        Message sent.
      </p>
    )}
    {p.errors && (
      <div class="warning" role="alert">
        <p>These did not go out. Only they are left in the form, so you can try again:</p>
        <ul>
          {p.errors.map((e) => (
            <li>{e}</li>
          ))}
        </ul>
      </div>
    )}
    <section class="card">
      <form method="post" action="/message" class="stack">
        <label>
          To, one person per line: email, phone number or both. Each gets a separate message.
          <textarea
            name="to"
            rows={3}
            required
            placeholder={'555-234-0000\nMs. Rivera <rivera@example.com>'}
          >
            {p.values.to}
          </textarea>
        </label>
        <label>
          Subject (emails only)
          <input name="subject" required maxlength={200} value={p.values.subject} />
        </label>
        <label>
          Message
          <textarea name="message" rows={5} required maxlength={5000}>
            {p.values.message}
          </textarea>
        </label>
        <p id="count" class="muted"></p>
        <p id="too-long" class="warning" role="status" hidden>
          Over {SMS_MAX} characters: too long to text. It can still go to email addresses.
        </p>
        <p class="muted">
          You get a copy of emails, but not of texts, and nothing is added to the student's history.
        </p>
        <div class="actions">
          <button class="primary">Review</button>
        </div>
      </form>
    </section>
    <script dangerouslySetInnerHTML={{ __html: counter }} />
  </main>
)

// ?student= fills in that student's parents.
message.get(
  '/',
  validate(
    'query',
    z.object({
      student: z.coerce.number().int().positive().optional(),
      sent: z.string().optional(),
    }),
  ),
  async (c) => {
    const { student, sent } = c.req.valid('query')
    const parents = student ? await getParents(c.env.DB, student) : []
    const values = {
      to: parents.map(formatParent).join('\n'),
      subject: `Message from ${c.env.TEACHER_NAME}`,
    }
    return c.render(<MessagePage values={values} sent={!!sent} />)
  },
)

// The confirmation step. Nothing is sent until its button posts to /message/send.
message.post('/', validate('form', messageForm), (c) => {
  const { to, subject, message } = c.req.valid('form')
  const { emails, phones } = recipients(to)
  const total = emails.length + phones.length
  return c.render(
    <main>
      <h1>Send this message?</h1>
      <section class="card">
        {emails.length > 0 && (
          <p>
            <strong>Email to:</strong> {emails.join(', ')}
            <br />
            <strong>Subject:</strong> {subject}
          </p>
        )}
        {phones.length > 0 && (
          <p>
            <strong>Text to:</strong> {phones.map(formatPhone).join(', ')}
          </p>
        )}
        <p style="white-space: pre-line">{message}</p>
        <form
          method="post"
          action="/message/send"
          class="actions"
          onsubmit="this.querySelector('.primary').disabled = true"
        >
          <input type="hidden" name="to" value={to.map(formatParent).join('\n')} />
          <input type="hidden" name="subject" value={subject} />
          <input type="hidden" name="message" value={message} />
          <button formaction="/message/edit">Go back and edit</button>
          <button class="primary">
            Send {total} message{total === 1 ? '' : 's'}
          </button>
        </form>
      </section>
    </main>,
  )
})

message.post('/edit', validate('form', messageForm), (c) => {
  const { to, ...rest } = c.req.valid('form')
  return c.render(<MessagePage values={{ to: to.map(formatParent).join('\n'), ...rest }} />)
})

message.post('/send', validate('form', messageForm), async (c) => {
  const { to, subject, message } = c.req.valid('form')
  const { env } = c
  const { emails, phones } = recipients(to)
  const failed: string[] = []
  const errors: string[] = []
  const attempt = async (recipient: string, send: () => Promise<unknown>) => {
    try {
      await send()
    } catch (err) {
      failed.push(recipient)
      errors.push(`${recipient}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  for (const email of emails)
    await attempt(email, () =>
      env.EMAIL.send({
        from: { name: env.TEACHER_NAME, email: env.FROM_EMAIL },
        replyTo: env.TEACHER_EMAIL,
        to: email,
        bcc: env.TEACHER_EMAIL,
        subject,
        text: message,
      }),
    )
  for (const phone of phones)
    await attempt(formatPhone(phone), () => sendText(env, phone, stripAccents(message)))
  // Redirect so a page reload can't send it again.
  if (!failed.length) return c.redirect('/message?sent=1', 303)
  return c.render(
    <MessagePage values={{ to: failed.join('\n'), subject, message }} errors={errors} />,
  )
})
