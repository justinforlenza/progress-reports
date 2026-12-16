import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { sign } from 'hono/jwt'
import { expect, vi } from 'vite-plus/test'

export const TEAM = 'https://team.cloudflareaccess.com'
export const AUD = 'test-aud'

// Stubs the Access JWKS endpoint and returns the matching private key.
export async function keyPair() {
  const { publicKey, privateKey } = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair
  const pub = {
    ...((await crypto.subtle.exportKey('jwk', publicKey)) as JsonWebKey),
    kid: 'k1',
    alg: 'RS256',
  }
  const priv = {
    ...((await crypto.subtle.exportKey('jwk', privateKey)) as JsonWebKey),
    kid: 'k1',
    alg: 'RS256',
  }
  vi.stubGlobal('fetch', async (url: string) => {
    expect(url).toBe(`${TEAM}/cdn-cgi/access/certs`)
    return Response.json({ keys: [pub] })
  })
  return priv
}

export const token = async (priv: JsonWebKey, aud: string) =>
  sign({ aud, iss: TEAM, exp: Math.floor(Date.now() / 1000) + 60 }, priv, 'RS256')

// The subset of D1 the app uses, backed by in-memory SQLite with the real migrations.
export function fakeD1() {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  for (const f of readdirSync('migrations').sort()) db.exec(readFileSync(`migrations/${f}`, 'utf8'))
  const stmt = (sql: string, args: SQLInputValue[] = []) => ({
    bind: (...a: SQLInputValue[]) => stmt(sql, a),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) ?? null,
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  })
  type Stmt = ReturnType<typeof stmt>
  return {
    sqlite: db,
    prepare: (sql: string) => stmt(sql),
    batch: async (stmts: Stmt[]) => {
      db.exec('BEGIN')
      try {
        const out = []
        for (const s of stmts) out.push(await s.run())
        db.exec('COMMIT')
        return out
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
    },
  }
}

// A fresh database plus signed-in request helpers. Call in beforeEach.
export async function setup() {
  const db = fakeD1()
  const email = { send: vi.fn(async (_msg: unknown) => ({ messageId: 'test' })) }
  const env = {
    ACCESS_TEAM_DOMAIN: TEAM,
    ACCESS_AUD: AUD,
    DB: db,
    EMAIL: email,
    SEND_REPORTS: { create: vi.fn(async (_opts: unknown) => ({})) },
    FROM_EMAIL: 'reports@example.com',
    TEACHER_EMAIL: 'teacher@example.com',
    TEACHER_NAME: 'Test Teacher',
    VOIPMS_SECURITY_CODE: 'Az09',
    APP_URL: 'https://reports.example.com',
  } as unknown as Env
  const auth = await token(await keyPair(), AUD)
  const { app } = await import('../src/index')
  // Origin satisfies the csrf() middleware.
  const headers = { 'Cf-Access-Jwt-Assertion': auth, Origin: 'http://localhost' }
  return {
    db,
    env,
    email,
    rows: (sql: string) => db.sqlite.prepare(sql).all(),
    get: (path: string) => app.request(path, { headers }, env),
    post: (path: string, form: Record<string, string>) =>
      app.request(path, { method: 'POST', headers, body: new URLSearchParams(form) }, env),
    patch: (path: string, json: unknown) =>
      app.request(
        path,
        {
          method: 'PATCH',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify(json),
        },
        env,
      ),
  }
}
