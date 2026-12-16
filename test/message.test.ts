import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { setup } from './helpers'

let t: Awaited<ReturnType<typeof setup>>
beforeEach(async () => {
  t = await setup()
})
afterEach(() => vi.unstubAllGlobals())

const form = { subject: 'Hello', message: 'See you at 5, José' }

it('sends each person a separate message', async () => {
  const to = 'P One <one@example.com> 555-234-0000\ntwo@example.com\n555-234-0000'
  const res = await t.post('/message/send', { ...form, to })
  expect(res.headers.get('location')).toBe('/message?sent=1')
  const email = {
    from: { name: 'Test Teacher', email: 'reports@example.com' },
    replyTo: 'teacher@example.com',
    bcc: 'teacher@example.com',
    subject: 'Hello',
    text: 'See you at 5, José',
  }
  expect(t.email.send.mock.calls.map(([m]) => m)).toEqual([
    { ...email, to: 'one@example.com' },
    { ...email, to: 'two@example.com' },
    {
      from: 'reports@example.com',
      to: 'sms@voip.ms',
      subject: '5552340000.Az09',
      text: 'See you at 5, Jose',
    },
  ])
})

it('keeps only the failed recipients in the form', async () => {
  t.email.send.mockRejectedValueOnce(new Error('mailbox unavailable'))
  const res = await t.post('/message/send', { ...form, to: 'one@example.com\n555-234-0000' })
  const page = await res.text()
  expect(page).toContain('one@example.com: mailbox unavailable')
  expect(page).toMatch(/<textarea name="to"[^>]*>one@example\.com<\/textarea>/)
  expect(t.email.send).toHaveBeenCalledTimes(2)
})

it('rejects a long text but allows a long email', async () => {
  const message = 'x'.repeat(161)
  expect((await t.post('/message/send', { ...form, message, to: '555-234-0000' })).status).toBe(400)
  expect(t.email.send).not.toHaveBeenCalled()
  expect((await t.post('/message/send', { ...form, message, to: 'a@example.com' })).status).toBe(
    303,
  )
})

it("fills in a student's parents", async () => {
  t.db.sqlite.exec(`
    INSERT INTO groups (id, name) VALUES (1, 'Alpha');
    INSERT INTO students (id, group_id, first_name, last_name) VALUES (1, 1, 'Ann', 'A');
    INSERT INTO parents (student_id, name, phone) VALUES (1, 'P One', '5552340000');
  `)
  expect(await (await t.get('/students')).text()).toContain('href="/message?student=1"')
  expect(await (await t.get('/message?student=1')).text()).toContain('P One &lt;555-234-0000&gt;')
})

it('asks for confirmation before sending', async () => {
  const to = 'P One <one@example.com> 555-234-0000'
  const review = await (await t.post('/message', { ...form, to })).text()
  expect(review).toContain('Send 2 messages')
  expect(review).toContain('action="/message/send"')
  expect(review).toContain('value="P One &lt;one@example.com&gt; 555-234-0000"')
  const edit = await (await t.post('/message/edit', { ...form, to })).text()
  expect(edit).toContain('See you at 5, José</textarea>')
  expect(t.email.send).not.toHaveBeenCalled()
})

it('warns about length with a working script', async () => {
  const page = await (await t.get('/message')).text()
  expect(page).toContain('replace(/\\p{M}/gu')
  expect(page).toContain('warn.hidden = n <= 160')
})
