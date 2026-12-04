import { zValidator } from '@hono/zod-validator'
import type { ValidationTargets } from 'hono'
import { z } from 'zod'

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

// One parent per line: "Ms. Rivera <rivera@example.com>" or a bare email.
export const parentLines = z
  .string()
  .transform((s) =>
    s
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const m = l.match(/^(.*?)\s*<([^>]*)>$/)
        return m ? { name: m[1] || null, email: m[2].trim() } : { name: null, email: l }
      }),
  )
  .pipe(
    z
      .array(z.object({ name: z.string().max(100).nullable(), email: z.email() }))
      .min(1, 'add at least one parent email'),
  )

export const formatParent = (p: { name: string | null; email: string }) =>
  p.name ? `${p.name} <${p.email}>` : p.email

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
