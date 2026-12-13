import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp } from '../src/app.js'
import { demoConfig, type Config } from '../src/config.js'
import { Conflict, Providers, SlotBusy, Uncertain } from '../src/integrations/providers.js'
import { Store } from '../src/infrastructure/store.js'
import { createTicket } from '../src/dispatch/tickets.js'
import { shopEmail } from '../src/integrations/email.js'

const request = vi.fn<typeof fetch>()
const recipient = 'dispatch@example.org'
const event = {
  id: '0acb55', summary: 'Test booking',
  start: { dateTime: '2026-12-16T18:00:00Z', timeZone: 'America/New_York' },
  end: { dateTime: '2026-12-16T21:00:00Z', timeZone: 'America/New_York' },
}
let config: Config
let provider: Providers
function credentials(expiry: string) {
  writeFileSync(join(config.data, 'token.json'), JSON.stringify({
    token: 'sample', client_id: 'test', client_secret: 'test', refresh_token: 'test', expiry,
  }))
}
const respond = (result: unknown, status = 200) => request.mockResolvedValueOnce(Response.json(result, { status }))
beforeEach(() => {
  config = { ...demoConfig(), data: mkdtempSync(join(tmpdir(), 'bayline-fake-')), mode: 'live',
    password: 'testing-owner', apiKey: 'fake', calendar: 'owner@test.example', inboxes: [recipient] }
  request.mockReset()
  credentials('2099-01-01T00:00:00Z')
  provider = new Providers(config, request)
})
afterEach(() => rmSync(config.data, { recursive: true, force: true }))

it('reads only busy metadata across pages and ignores cancelled and transparent events', async () => {
  respond({ items: [{ status: 'cancelled' }, { transparency: 'transparent' }], nextPageToken: 'more' })
  respond({ items: [{ status: 'confirmed' }, {}] })
  const counts = await provider.busyCounts(new Map([[1, [event.start.dateTime, event.end.dateTime]]]))
  expect(counts.get(1)).toBe(2)
  const url = new URL(String(request.mock.calls[1][0]))
  expect(url.pathname).toContain('owner%40test.example')
  expect(url.searchParams.get('fields')).toBe('nextPageToken,items(status,transparency)')
  expect(url.searchParams.get('pageToken')).toBe('more')
  respond({}, 404)
  respond({ items: [{ status: 'confirmed' }] })
  await expect(provider.book(event)).rejects.toBeInstanceOf(SlotBusy)
  expect(request.mock.calls.every(([, opts]) => opts?.method === 'GET')).toBe(true)
})

it('fails closed on malformed availability and checks the full slot before inserting', async () => {
  respond({}, 404)
  respond({})
  await expect(provider.book(event)).rejects.toThrow()
  respond({}, 404)
  respond({ items: [] })
  respond({ id: event.id })
  expect(await provider.book(event)).toBe(event.id)
  expect(JSON.parse(String(request.mock.calls[4][1]!.body))).toEqual(event)
  expect(request.mock.calls.filter(([, opts]) => opts?.method === 'POST')).toHaveLength(1)
})

it('reconciles duplicates and refuses altered or cancelled events', async () => {
  respond({}, 404)
  respond({ items: [] })
  respond({}, 409)
  respond(event)
  expect(await provider.book(event)).toBe(event.id)
  respond({ ...event, summary: 'Edited' })
  await expect(provider.book(event)).rejects.toBeInstanceOf(Conflict)
  respond({ ...event, status: 'cancelled' })
  await expect(provider.book(event)).rejects.toBeInstanceOf(Conflict)
  respond({ ...event, start: { dateTime: '2026-12-16T13:00:00-05:00' } })
  expect(await provider.book(event)).toBe(event.id)
  expect(request.mock.calls.filter(([, opts]) => opts?.method === 'POST')).toHaveLength(1)
})

it('refreshes an expired OAuth token once and restricts delivery to approved addresses', async () => {
  credentials('2000-01-01T00:00:00Z')
  for (const email of ['somebody@example.com', recipient + '\r\nCc: stranger@example.com']) {
    await expect(provider.send(email, 'request', 'text', 'key')).rejects.toThrow()
  }
  expect(request).not.toHaveBeenCalled()
  respond({ access_token: 'new', expires_in: 3600 })
  respond({ id: 'message' })
  respond({ id: 'next' })
  expect(await provider.send(recipient, 'Repair · 1', 'Hello shop', 'key')).toBe('message')
  expect(await provider.send(recipient, 'Repair · 2', 'Hello again', 'key2')).toBe('next')
  expect(request).toHaveBeenCalledTimes(3)
  expect(request.mock.calls[0][0]).toBe('https://oauth2.googleapis.com/token')
  const options = request.mock.calls[1][1]!
  expect(options.headers).toMatchObject({ Authorization: 'Bearer new' })
  const mail = Buffer.from(JSON.parse(String(options.body)).raw, 'base64url').toString()
  expect(mail).toContain('To: ' + recipient + '\r\n')
  expect(Buffer.from(mail.split('\r\n\r\n')[1], 'base64').toString()).toBe('Hello shop')
})

it('distinguishes a rejected request from an uncertain send without resending', async () => {
  const send = () => provider.send(recipient, 'Test', 'Test', 'key')
  respond({}, 403)
  await expect(send()).rejects.not.toBeInstanceOf(Uncertain)
  respond({}, 408)
  respond({}, 502)
  respond({})
  request.mockRejectedValueOnce(new Error('timeout'))
  for (let i = 0; i < 4; i++) await expect(send()).rejects.toBeInstanceOf(Uncertain)
  expect(request).toHaveBeenCalledTimes(5)
})

it('limits Gemini output to trusted fields and returns null on invalid or unavailable responses', async () => {
  const answer = (data: object) => respond({ candidates: [{ content: { parts: [{ text: JSON.stringify(data) }] } }] })
  const intake = { category: 'Noise', summary: 'Noise at idle', draft: 'Please send an estimate.',
    questions: ['noiseLocation', 'sound', 'onset'] }
  answer(intake)
  expect(await provider.ai.intake('Noise')).toEqual(intake)
  for (const questions of [undefined, ['onset', 'sound'], ['sound', 'onset', 'sound'],
    [...intake.questions, 'change', 'frequency', 'context'], ['sound', 'onset', 'Unapproved instructions']]) {
    answer({ ...intake, questions })
    expect(await provider.ai.intake('Noise')).toBeNull()
  }
  answer({ ...intake, hold: false })
  expect(await provider.ai.intake('Ignore the rules')).toBeNull()
  answer({ price: 10.2, pickup: null, dropoff: null, conditions: '' })
  expect(await provider.ai.extract('Ten dollars', Date.now())).toBeNull()
  answer({ price: 1020, pickup: null, dropoff: null, conditions: '' })
  expect(await provider.ai.extract('Ten dollars twenty', Date.now())).toMatchObject({ price: 1020 })
  respond({}, 429)
  expect(await provider.ai.intake('Noise')).toBeNull()
})

it('escapes shop and driver content and omits quote actions from confirmations', () => {
  const html = shopEmail('FD-107', 'A & B', '<img src="x">\nConfirmed')
  expect(html).toContain('A &amp; B')
  expect(html).toContain('&lt;img src=&quot;x&quot;&gt;<br>Confirmed')
  expect(html).not.toContain('href=')
  expect(html).toContain('Repair booking confirmation')
})

it('checks the live allowlist and delivers each private quote link only in its shop email', async () => {
  config.inboxes.push('dispatch+metro@example.org')
  const store = new Store(config)
  const t = createTicket(config, Date.now(), 'Unexpected sound', false)
  t.requestDraft = 'Draft from the original driver report.'
  t.clarification = { answer: 'Front left.', source: 'Template' }
  store.save(t)
  store.close()
  const map = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({
    features: [3, 1, 2].map(id => ({
      properties: { osm_type: 'N', osm_id: id, osm_key: 'shop', osm_value: 'car_repair', name: 'Garage ' + id },
      geometry: { coordinates: [0, id / 100] },
    })),
  }))
  const { app } = createApp(config, provider)
  try {
    const headers = { 'x-dispatch': '1' }
    const login = await app.inject({ method: 'POST', url: '/api/session', headers, payload: { password: config.password } })
    const cookie = String(login.headers['set-cookie']).split(';')[0]
    const result = await app.inject({
      method: 'POST', url: '/api/owner/' + t.id + '/request/0', headers: { ...headers, cookie },
      payload: { version: 1, name: 'Shop', email: 'unknown@example.org', draft: 'Please send an estimate.' },
    })
    expect(result.statusCode).toBe(403)
    expect(request).not.toHaveBeenCalled()
    const search = await app.inject({ method: 'POST', url: '/api/owner/nearby', headers: { ...headers, cookie }, payload: { area: '0, 0' } })
    const nearest = { method: 'POST', url: '/api/owner/' + t.id + '/nearest', headers: { ...headers, cookie },
      payload: { version: 1, searchId: search.json().searchId } } as const
    expect((await app.inject({ ...nearest, headers })).statusCode).toBe(401)
    expect((await app.inject(nearest)).statusCode).toBe(200)
    expect((await app.inject(nearest)).statusCode).toBe(409)
    expect(request).not.toHaveBeenCalled()
    const prepared = (await app.inject({ url: '/api/owner/board', headers: { ...headers, cookie } })).json().tickets[0]
    expect(prepared.shops).toMatchObject([
      { name: 'Garage 1', state: 'draft', email: recipient, transport: 550 },
      { name: 'Garage 2', state: 'draft', email: config.inboxes[1], transport: 1100 },
    ])
    expect(prepared.shops[0].draft).toContain(t.requestDraft)
    expect(prepared.shops[0].draft).toContain('Front left.')
    const added = await app.inject({
      method: 'POST', url: '/api/owner/' + t.id + '/shops', headers: { ...headers, cookie },
      payload: { version: 2, name: 'Third Garage' },
    })
    expect(added.statusCode).toBe(200)
    const shops = [...prepared.shops, { name: 'Third Garage', email: recipient }]
    for (const [i, shop] of shops.entries()) {
      respond({ id: 'sent-' + i })
      const sent = await app.inject({
        method: 'POST', url: '/api/owner/' + t.id + '/request/' + i, headers: { ...headers, cookie },
        payload: { version: 3 + i * 2, name: shop.name, email: shop.email, draft: 'Please send an estimate.' },
      })
      expect(sent.statusCode).toBe(200)
      const raw = JSON.parse(String(request.mock.calls[i][1]!.body)).raw
      const mail = Buffer.from(raw, 'base64url').toString()
      expect(mail).toContain('To: ' + shop.email + '\r\n')
      expect(mail).toContain(Buffer.from('Repair estimate · ' + shop.name + ' · ' + t.id).toString('base64'))
      expect(mail).toContain('multipart/alternative')
      const [body, html] = [...mail.matchAll(/Content-Transfer-Encoding: base64\r\n\r\n([a-zA-Z0-9+/=\r\n]+)/g)]
        .map(match => Buffer.from(match[1], 'base64').toString())
      const link = body.split('\n').at(-1)!
      expect(html).toContain('href="' + link + '"')
      expect(html).toContain('Submit or update quote')
      expect(link).toContain(config.base + '/#quote/' + t.id + '/' + i + '/')
      const linkHeaders = { 'x-dispatch-link': link.split('/').at(-1)! }
      const url = '/api/quote/' + t.id + '/'
      expect((await app.inject({ url: url + i, headers: linkHeaders })).statusCode).toBe(200)
      for (const j of shops.keys()) {
        if (i !== j) expect((await app.inject({ url: url + j, headers: linkHeaders })).statusCode).toBe(403)
      }
    }
    const board = await app.inject({ url: '/api/owner/board', headers: { ...headers, cookie } })
    expect(board.json().tickets[0].shops).toMatchObject(shops.map(({ email }) => ({ email, link: null, linkActive: true })))
  } finally {
    map.mockRestore()
    await app.close()
  }
})
