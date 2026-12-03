import { sign } from 'hono/jwt'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { app } from '../src/index'

const TEAM = 'https://team.cloudflareaccess.com'
const AUD = 'test-aud'
const first = vi.fn(async () => null)
const env = {
  ACCESS_TEAM_DOMAIN: TEAM,
  ACCESS_AUD: AUD,
  DB: { prepare: () => ({ first }) },
} as unknown as Env

async function keyPair() {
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

const token = async (priv: JsonWebKey, aud: string) =>
  sign({ aud, iss: TEAM, exp: Math.floor(Date.now() / 1000) + 60 }, priv, 'RS256')

afterEach(() => vi.unstubAllGlobals())

describe('accessAuth', () => {
  it('rejects requests without the Access header', async () => {
    const res = await app.request('/', {}, env)
    expect(res.status).toBe(403)
  })

  it('rejects a token for another audience', async () => {
    const priv = await keyPair()
    const res = await app.request(
      '/',
      { headers: { 'Cf-Access-Jwt-Assertion': await token(priv, 'other') } },
      env,
    )
    expect(res.status).toBe(403)
  })

  it('lets a valid Access token through to the dashboard', async () => {
    const priv = await keyPair()
    const res = await app.request(
      '/',
      { headers: { 'Cf-Access-Jwt-Assertion': await token(priv, AUD) } },
      env,
    )
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('No weekly batch yet.')
  })
})
