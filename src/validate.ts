import { zValidator } from '@hono/zod-validator'
import type { ValidationTargets } from 'hono'
import { z } from 'zod'
import type { Parent } from './db/queries'

// Plain-text 400 listing what was wrong, instead of zod-validator's JSON (these are HTML forms).
export const validate = <T extends z.ZodType, K extends keyof ValidationTargets>(
  target: K,
  schema: T,
) =>
  zValidator(target, schema, (r, c) => {
    if (!r.success)
      return c.text(
        r.error.issues.map((i) => `${i.path.join('.') || 'form'}: ${i.message}`).join('\n'),
        400,
      )
  })

export const idParam = z.object({ id: z.coerce.number().int().positive() })

// Unchecked boxes are absent from the form body.
export const checkbox = z
  .literal('on')
  .optional()
  .transform((v) => (v ? 1 : 0))

export const name = z.string().trim().min(1).max(100)

// One parent per line: an email, a US phone number, or both, with an optional name, e.g.
// "Ms. Rivera <rivera@example.com> 555-234-0000", "Mr. Kim <555-234-0000>" or a bare email.
export const parentLines = z
  .string()
  .transform((s) =>
    s
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const m = l.match(/^(.*?)\s*<([^>]*)>(.*)$/)
        const words = (m ? `${m[2]} ${m[3]}` : l).split(/\s+/)
        const email = words.find((w) => w.includes('@')) ?? null
        const phone = words.filter((w) => w !== email).join('')
        return {
          name: m?.[1] || null,
          email,
          phone: phone.replace(/[().+-]/g, '').replace(/^1(?=\d{10}$)/, '') || null,
        }
      }),
  )
  .pipe(
    z
      .array(
        z
          .object({
            name: z.string().max(100).nullable(),
            email: z.email().nullable(),
            phone: z
              .string()
              .regex(/^[2-9]\d{9}$/, 'not an email address or 10-digit phone number')
              .nullable(),
          })
          .refine((p) => p.email || p.phone, 'needs an email address or phone number'),
      )
      .min(1, 'add at least one parent email or phone number'),
  )

export const formatPhone = (p: string) => p.replace(/^(\d{3})(\d{3})/, '$1-$2-')

// The inverse of parentLines.
export const formatParent = (p: Parent) => {
  const [first, ...rest] = [p.email, p.phone && formatPhone(p.phone)].filter(Boolean)
  return [p.name ? `${p.name} <${first}>` : first, ...rest].join(' ')
}

// Form values arrive as strings; blank means "not filled in yet" (NULL).
export const count = z
  .string()
  .trim()
  .transform((v) => (v === '' ? null : Number(v)))
  .pipe(z.number().int().min(0).max(7).nullable())

export const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v || null)
