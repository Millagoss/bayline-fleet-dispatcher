import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseEnv } from 'node:util'
import cookie from '@fastify/cookie'
import Fastify from 'fastify'
import { z } from 'zod'
import { demoConfig, root } from '../config.js'
import { Gemini } from './gemini.js'

const host = '127.0.0.1:8765'
export const origin = 'http://' + host
const callback = origin + '/callback'
const auth = 'https://accounts.google.com/o/oauth2/v2/auth'
const exchange = 'https://oauth2.googleapis.com/token'
const scopes = ['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/calendar.events.owned']
const random = () => randomBytes(32).toString('base64url')
const installed = z.object({ installed: z.object({
  client_id: z.string().regex(/^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/),
  client_secret: z.string().regex(/^[a-zA-Z0-9_-]{10,200}$/),
}) })
const authorization = z.object({
  access_token: z.string().min(1), refresh_token: z.string().min(1),
  expires_in: z.number().positive(), scope: z.string(),
})
type Consent = { client: z.infer<typeof installed>['installed']; verifier: string; state: string; expires: number }

function setValue(file: string, key: string, value: string) {
  const line = new RegExp('^[ \\t]*(?:export[ \\t]+)?' + key + '[ \\t]*=.*$', 'gm')
  const entry = key + '=' + value
  return line.test(file) ? file.replace(line, entry) : file.trimEnd() + '\n' + entry + '\n'
}

export function createSetup(directory = root, request = fetch) {
  const data = resolve(directory, 'data')
  const env = resolve(directory, '.env')
  const json = (name: string) => resolve(data, name + '.json')
  const clientFile = json('google-client')
  const tokenFile = json('token')
  const exclusive = { flag: 'wx', mode: 0o600 }
  mkdirSync(data, { recursive: true, mode: 0o700 })
  if (!existsSync(env)) writeFileSync(env, readFileSync(resolve(directory, '.env.example')), exclusive)
  const nonce = random()
  const expires = Date.now() + 3600_000
  let pending: Consent | undefined
  let checking = false
  const status = () => ({
    gemini: Boolean(parseEnv(readFileSync(env, 'utf8')).GEMINI_API_KEY),
    client: existsSync(clientFile), connected: existsSync(tokenFile),
  })

  const app = Fastify({ logger: false, bodyLimit: 16384 })
  app.register(cookie)
  app.addHook('onRequest', async (req, res) => {
    res.headers({
      'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-" + nonce + "'",
    })
    if (req.headers.host !== host || Date.now() >= expires) {
      return res.code(403).send({ error: 'Invalid host or expired setup session.' })
    }
    if (req.method !== 'GET' && (req.headers.origin !== origin || req.headers['x-setup'] !== nonce ||
        req.headers['content-type'] !== 'application/json')) {
      return res.code(403).send({ error: 'Open the local setup page to continue.' })
    }
  })
  app.setErrorHandler((err, _, res) => {
    const statusCode = (err as { statusCode?: number }).statusCode
    return res.code(statusCode === 413 ? 413 : 400).send({ error: 'Invalid setup request.' })
  })
  app.get('/', async (_, res) => {
    const html = readFileSync(resolve(root, 'backend/assets/setup.html'), 'utf8')
    return res.type('text/html').send(html.replace('__SESSION__', nonce))
  })
  app.get('/status', async () => status())
  app.post('/gemini', async (req, res) => {
    const form = z.object({ key: z.string().regex(/^[A-Za-z0-9._-]{25,512}$/), free: z.literal(true) }).safeParse(req.body)
    if (!form.success) return res.code(400).send({ error: 'Confirm the free tier and enter a valid key.' })
    if (checking || status().gemini) return res.code(409).send({ error: 'A key is configured or being checked.' })
    checking = true
    try {
      const config = { ...demoConfig(), apiKey: form.data.key, mode: 'live' as const }
      const result = await new Gemini(config, request).intake('Sample van. Air conditioning blows warm air.')
      if (!result) return res.code(400).send({ error: 'Check the project, key and free quota. No key saved.' })
      const current = readFileSync(env, 'utf8')
      if (parseEnv(current).GEMINI_API_KEY) return res.code(409).send({ error: 'A key is already configured.' })
      const updated = setValue(current, 'GEMINI_MODEL', config.model)
      writeFileSync(env, setValue(updated, 'GEMINI_API_KEY', config.apiKey))
      return { ok: true }
    } finally {
      checking = false
    }
  })
  app.post('/connect', async (req, res) => {
    const form = z.object({ free: z.literal(true), client: z.unknown().optional() }).parse(req.body)
    if (status().connected) return res.code(409).send({ error: 'An authorization is already saved.' })
    if (pending && pending.expires > Date.now()) return res.code(409).send({ error: 'Finish the pending sign-in first.' })
    const input = existsSync(clientFile) ? JSON.parse(readFileSync(clientFile, 'utf8')) : form.client
    const { installed: client } = installed.parse(input)
    const state = random()
    const verifier = random()
    const params = new URLSearchParams({
      client_id: client.client_id, redirect_uri: callback, response_type: 'code', scope: scopes.join(' '),
      prompt: 'consent', access_type: 'offline', state, code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    })
    pending = { client, state, verifier, expires: Date.now() + 600_000 }
    res.setCookie('setup_state', state, { path: '/callback', maxAge: 600, httpOnly: true, sameSite: 'lax' })
    return { url: auth + '?' + params }
  })
  app.get('/callback', async (req, res) => {
    const query = req.query as { state?: string; code?: string }
    if (!pending || query.state !== pending.state || req.cookies.setup_state !== pending.state || Date.now() >= pending.expires) {
      return res.code(403).send({ error: 'This sign-in has expired or does not match.' })
    }
    const { client, verifier } = pending
    pending = undefined
    res.clearCookie('setup_state', { path: '/callback' })
    if (!query.code || typeof query.code !== 'string') return res.redirect('/?result=cancelled')
    try {
      const response = await request(exchange, {
        method: 'POST', signal: AbortSignal.timeout(15000), redirect: 'error',
        body: new URLSearchParams({
          ...client, code: query.code, code_verifier: verifier, redirect_uri: callback, grant_type: 'authorization_code',
        }),
      })
      if (!response.ok) return res.redirect('/?result=failed')
      const token = authorization.safeParse(await response.json())
      if (!token.success || !scopes.every(s => token.data.scope.split(' ').includes(s))) {
        return res.redirect('/?result=incomplete')
      }
      const { access_token, refresh_token, expires_in } = token.data
      if (!existsSync(clientFile)) {
        const installed = { ...client, auth_uri: auth, token_uri: exchange, redirect_uris: ['http://localhost'] }
        writeFileSync(clientFile, JSON.stringify({ installed }), exclusive)
      }
      writeFileSync(tokenFile, JSON.stringify({
        ...client, token: access_token, refresh_token, token_uri: exchange, scopes,
        expiry: new Date(Date.now() + expires_in * 1000).toISOString(),
      }), exclusive)
      return res.redirect('/?result=connected')
    } catch {
      return res.redirect('/?result=failed')
    }
  })
  return app
}
