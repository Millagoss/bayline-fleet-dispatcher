import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import cookie from '@fastify/cookie'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { ZodError } from 'zod'
import type { Config } from '../config.js'
import { login, RequestError } from '../domain/models.js'
import { utc, type Clock } from '../domain/time.js'

const hash = (s: string) => createHash('sha256').update(s).digest()
const lifetime = 8 * 60 * 60

export function sessions(app: FastifyInstance, config: Config, clock: Clock) {
  const name = 'bayline_node_' + config.mode
  const tokens = new Map<string, number>()
  const active = (req: FastifyRequest) => (tokens.get(req.cookies[name] ?? '') ?? 0) > performance.now()
  app.register(cookie)
  app.addHook('onRequest', async (req, res) => {
    res.headers({
      'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'",
    })
    if (!/^(localhost|127\.0\.0\.1)(:\d{1,5})?$/i.test(req.headers.host || '')) {
      throw new RequestError(400, 'Invalid host.')
    }
    if (!['GET', 'HEAD'].includes(req.method) &&
        (req.headers['x-dispatch'] !== '1' || (req.headers.origin ?? config.base) !== config.base)) {
      throw new RequestError(403, 'Open the configured app origin.')
    }
  })
  app.setErrorHandler((error, _req, res) => {
    if (error instanceof RequestError) return res.code(error.status).send({ detail: error.message })
    if (error instanceof ZodError) return res.code(422).send({ detail: 'Check the fields and try again.' })
    const status = (error as { statusCode?: number }).statusCode ?? 500
    if (status >= 400 && status < 500) return res.code(status).send({ detail: 'Invalid request.' })
    return res.code(500).send({ detail: 'Unable to complete this action.' })
  })
  app.get('/api/session', async req => ({
    mode: config.mode, zone: config.zone, protected: Boolean(config.password), now: utc(clock()), active: active(req),
  }))
  app.post('/api/session', async (req, res) => {
    if (!timingSafeEqual(hash(login.parse(req.body).password), hash(config.password))) {
      throw new RequestError(401, 'Incorrect owner password.')
    }
    for (const [token, expiry] of tokens) if (expiry <= performance.now()) tokens.delete(token)
    const token = randomBytes(32).toString('base64url')
    tokens.set(token, performance.now() + lifetime * 1000)
    res.setCookie(name, token, { path: '/', httpOnly: true, sameSite: 'strict', maxAge: lifetime, secure: config.base.startsWith('https:') })
    return { ok: true }
  })
  app.post('/api/logout', async (req, res) => {
    tokens.delete(req.cookies[name] ?? '')
    res.clearCookie(name, { path: '/' })
    return null
  })
  return async (req: FastifyRequest) => {
    if (!active(req)) throw new RequestError(401, 'Sign in as the fleet owner.')
  }
}
