import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { app } from '../src/index'
import { AUD, keyPair, TEAM, token } from './helpers'

const first = vi.fn(async () => null)
const env = {
  ACCESS_TEAM_DOMAIN: TEAM,
  ACCESS_AUD: AUD,
  DB: { prepare: () => ({ first }) },
} as unknown as Env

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
