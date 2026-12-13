import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createSetup, origin } from '../src/integrations/google-setup.js'

const request = vi.fn<typeof fetch>()
const host = new URL(origin).host
const key = 'fixture'.repeat(5)
const client = { installed: { client_id: 'test.apps.googleusercontent.com', client_secret: 'sample_value', token_uri: 'https://example.invalid' } }
let directory: string
let app: ReturnType<typeof createSetup>
let headers: Record<string, string>

beforeEach(async () => {
  request.mockReset()
  directory = mkdtempSync(join(tmpdir(), 'bayline-setup-'))
  writeFileSync(join(directory, '.env.example'), 'DISPATCH_MODE=demo\nGEMINI_API_KEY=\n')
  app = createSetup(directory, request)
  const page = await app.inject({ url: '/', headers: { host } })
  expect(page.headers['cache-control']).toBe('no-store')
  headers = { host, origin, 'x-setup': page.body.match(/<script nonce="([^"]+)"/)![1] }
})
afterEach(async () => {
  await app.close()
  rmSync(directory, { recursive: true, force: true })
})
const post = (url: string, payload: object, extra = {}) =>
  app.inject({ url, method: 'POST', payload, headers: { ...headers, ...extra } })

it('blocks invalid origins, forged requests and unconfirmed free tier without leaking secrets', async () => {
  for (const bad of [{ host: 'other' }, { origin: 'https://example.org' }, { 'x-setup': 'wrong' }]) {
    expect((await post('/gemini', { key, free: true }, bad)).statusCode).toBe(403)
  }
  expect((await post('/gemini', { key, free: false })).statusCode).toBe(400)
  expect((await post('/connect', { client, free: false })).statusCode).toBe(400)
  expect((await post('/gemini', { key: key.repeat(500), free: true })).statusCode).toBe(413)
  expect(request).not.toHaveBeenCalled()
  request.mockRejectedValueOnce(new Error(key))
  const failed = await post('/gemini', { key, free: true })
  expect(failed.statusCode).toBe(400)
  expect(failed.body).not.toContain(key)
  expect(readFileSync(join(directory, '.env'), 'utf8')).not.toContain(key)
})

it('preserves the environment and refuses to overwrite a verified key', async () => {
  const text = JSON.stringify({ category: 'Air', summary: 'Air conditioning', draft: 'Estimate please', questions: ['airflow', 'onset', 'frequency'] })
  request.mockResolvedValueOnce(Response.json({ candidates: [{ content: { parts: [{ text }] } }] }))
  expect((await post('/gemini', { key, free: true })).json()).toEqual({ ok: true })
  expect((await post('/gemini', { key, free: true })).statusCode).toBe(409)
  const env = parseEnv(readFileSync(join(directory, '.env'), 'utf8'))
  expect(env).toMatchObject({ GEMINI_API_KEY: key, DISPATCH_MODE: 'demo' })
  expect(request).toHaveBeenCalledOnce()
})

it.each([true, false])('checks state, browser cookie, PKCE and both scopes before saving credentials (complete=%s)', async complete => {
  const submit = () => post('/connect', { client, free: true })
  const result = await submit()
  const url = new URL(result.json().url)
  expect(url.origin).toBe('https://accounts.google.com')
  expect(url.searchParams.get('redirect_uri')).toBe(origin + '/callback')
  expect((await submit()).statusCode).toBe(409)
  const cookie = String(result.headers['set-cookie']).split(';')[0]
  const callback = '/callback?code=test&state=' + url.searchParams.get('state')
  const finish = () => app.inject({ url: callback, headers: { host, cookie } })
  expect((await app.inject({ url: callback, headers: { host } })).statusCode).toBe(403)
  expect((await app.inject({ url: callback + 'x', headers: { host, cookie } })).statusCode).toBe(403)
  const scope = url.searchParams.get('scope')!
  expect(scope.split(' ').map(s => s.split('/').at(-1))).toEqual(['gmail.send', 'calendar.events.owned'])
  request.mockResolvedValueOnce(Response.json({
    access_token: 'sample', refresh_token: 'test', expires_in: 3600, scope: complete ? scope : scope.split(' ')[0],
  }))
  expect((await finish()).headers.location).toBe('/?result=' + (complete ? 'connected' : 'incomplete'))
  expect((await finish()).statusCode).toBe(403)
  const [endpoint, options] = request.mock.calls[0]
  expect(endpoint).toBe('https://oauth2.googleapis.com/token')
  const verifier = (options!.body as URLSearchParams).get('code_verifier')!
  expect(createHash('sha256').update(verifier).digest('base64url')).toBe(url.searchParams.get('code_challenge'))
  const status = (await app.inject({ url: '/status', headers: { host } })).json()
  expect(status).toEqual({ gemini: false, client: complete, connected: complete })
  if (complete) {
    expect((await submit()).statusCode).toBe(409)
    expect(readFileSync(join(directory, 'data/google-client.json'), 'utf8')).not.toContain('example.invalid')
  }
})
