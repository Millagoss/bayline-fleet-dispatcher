import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp } from '../src/app.js'
import { ask } from '../src/dispatch/clarification.js'
import { demoConfig } from '../src/config.js'
import { rank, safety } from '../src/domain/decision.js'
import type { Ticket } from '../src/domain/models.js'
import { Providers, SlotBusy, Uncertain } from '../src/integrations/providers.js'
import { Store } from '../src/infrastructure/store.js'
import { examples } from '../src/dispatch/tickets.js'
import { hour, localTime } from '../src/domain/time.js'
import type { views } from '../src/dispatch/workflow.js'

const start = Date.parse('2026-12-16T17:00:00Z')
const path = '/api/owner/FD-107'
const config = { ...demoConfig(), password: 'testing' }
const schedule = {
  job: { name: 'Riverside service', start: '2026-12-17T11:00', end: '2026-12-17T13:00' },
  impact: 50000, transfer: 0, spare: 'available',
}
const quote = { price: 18000, dropoff: '2026-12-16T14:00', pickup: '2026-12-18T12:00', conditions: '' }
let now: number
let cookie: string
let provider: Providers
let app: ReturnType<typeof createApp>['app']
const network = vi.fn<typeof fetch>()

beforeEach(() => {
  now = start
  config.data = mkdtempSync(join(tmpdir(), 'bayline-test-'))
  network.mockReset()
  provider = new Providers(config, network)
  app = createApp(config, provider, () => now).app
  cookie = ''
})
afterEach(async () => {
  await app.close()
  vi.useRealTimers()
  rmSync(config.data, { recursive: true, force: true })
  expect(network).not.toHaveBeenCalled()
  vi.restoreAllMocks()
})

function api(url: string, payload?: object, headers: Record<string, string> = {}) {
  return app.inject({ method: payload ? 'POST' : 'GET', url, payload,
    headers: { cookie, 'x-dispatch': '1', ...headers } })
}
async function login() {
  const res = await api('/api/session', { password: 'testing' })
  expect(res.statusCode).toBe(200)
  cookie = String(res.headers['set-cookie']).split(';')[0]
  return res
}
async function board() {
  return (await api('/api/owner/board')).json<{report: string; tickets: ReturnType<typeof views>}>()
}
async function ticket() {
  return (await board()).tickets.find(t => t.id === 'FD-107')!
}
async function approval() {
  const { version, plan } = await ticket()
  return { version, index: plan.best, checked: true, fingerprint: plan.fingerprint }
}
const token = (link: string) => ({ 'x-dispatch-link': link.split('/').at(-1)!, cookie: '' })

it('varies the offline interview with the original symptoms and avoids duplicate questions', () => {
  const brakes = ask('The brakes grind and the van pulls left when I stop.', true)
  const starting = ask('Van will not start today', false)
  expect(brakes.questions).toHaveLength(5)
  expect(brakes.questions![0].options).toContain('Front left')
  expect(starting.source).toBe('Template')
  expect(starting.questions![0].options).toContain('Clicking')
  for (const detail of [brakes, starting, ask('Problem today, happened once', true)]) {
    const items = detail.questions!
    expect(items.length).toBeGreaterThanOrEqual(3)
    expect(items.length).toBeLessThanOrEqual(5)
    expect(new Set(items.map(q => q.question)).size).toBe(items.length)
    expect(items.every(q => q.options.length >= 3)).toBe(true)
  }
})

it('scopes the questions to one report and saves the original hold before model selection', async () => {
  await login()
  const report = 'Brakes grinding when I stop.'
  const headers = token((await board()).report)
  const intake = vi.spyOn(provider.ai, 'intake').mockImplementation(async () => {
    const saved = (await board()).tickets.find(t => t.report === report)
    expect(saved?.hold).toBe('Brake issue')
    return { category: 'Noise', summary: 'Grinding sound', draft: 'Please send a repair estimate.',
      questions: ['noiseLocation', 'braking', 'frequency'] }
  })
  const result = (await api('/api/report', { report }, headers)).json()
  expect(result.followup.source).toBe('Gemini')
  expect(result.followup.questions).toHaveLength(3)
  expect(result.followup.questions[0].options[0]).toBe('Front left')
  const url = '/api/report/' + result.id + '/clarify'
  const auth = token(result.followup.token)
  const body = { answers: [{ choices: [1, 0], other: 'Both corners' }, { other: 'Pedal felt odd.' }, null] }
  const summarize = vi.spyOn(provider.ai, 'summarizeReport').mockResolvedValue({ summary: 'Grinding at both front corners with unusual pedal feel.' })
  expect((await api(url, body, headers)).statusCode).toBe(403)
  expect((await api('/api/report/FD-107/clarify', body, auth)).statusCode).toBe(403)
  expect((await api('/api/owner/board', undefined, auth)).statusCode).toBe(401)
  for (const invalid of [{ answer: 'Legacy' }, { answers: [0, 1] }, { answers: [99, 0, 1] },
    { answers: [{ choices: [0, 0] }, null, null] }, { answers: [{ choices: [0, 5] }, null, null] },
    { answers: [{ choices: [0], other: ' ' }, null, null] }, { answers: [{ choices: [] }, null, null] },
    { answers: [null, null, null, null] }, { answers: [0, { other: ' ' }, 1] },
    { answers: [0, { other: 'x'.repeat(321) }, 1] }, { ...body, hold: false }]) {
    expect((await api(url, invalid, auth)).statusCode).toBe(422)
  }
  expect((await api(url, body, auth)).statusCode).toBe(200)
  expect((await api(url, body, auth)).statusCode).toBe(200)
  expect((await api(url, { answers: [0, 1, 2] }, auth)).statusCode).toBe(409)
  const t = (await board()).tickets.find(t => t.id === result.id)!
  expect(t).toMatchObject({ hold: 'Brake issue', version: 3, report })
  expect(summarize).toHaveBeenCalledOnce()
  expect(summarize).toHaveBeenCalledWith(report, t.clarification?.answer)
  expect(t.summary).toBe('Grinding at both front corners with unusual pedal feel.')
  expect(t.clarification?.questions?.map(q => q.response)).toEqual(['Front left · Front right · Both corners', 'Pedal felt odd.', null])
  expect(t.clarification).not.toHaveProperty('token')
  for (const shop of t.shops) {
    expect(shop.draft.split('Pedal felt odd.')).toHaveLength(2)
    expect(shop.draft).toContain('Front left · Front right · Both corners')
    expect(shop.draft).not.toContain('How often')
  }
  expect(intake).toHaveBeenCalledOnce()
})

it('adds new hold reasons and updates only unsent drafts without sending another email', async () => {
  await login()
  const send = vi.spyOn(provider, 'send')
  const result = (await api('/api/report', { report: 'Odd noise in the van' }, token((await board()).report))).json()
  expect(result.followup.source).toBe('Demo')
  const get = async () => (await board()).tickets.find(t => t.id === result.id)!
  const before = await get()
  const { name, email, draft } = before.shops[0]
  const form = { version: before.version, name, email, draft }
  await api('/api/owner/' + result.id + '/request/0', form)
  const prior = await get()
  const answer = 'There was a fuel smell too.'
  const url = '/api/report/' + result.id + '/clarify'
  const answers = result.followup.questions.map(() => null)
  answers[0] = { choices: [0, 1], other: answer }
  answers[1] = { choices: [0, 2] }
  expect((await api(url, { answers }, token(result.followup.token))).statusCode).toBe(200)
  const after = await get()
  expect(after.hold).toBe('Brake issue')
  expect(after.summary).toBe('Odd noise in the van')
  expect(after.clarification?.concern).toBe('Brake issue · Fuel issue')
  expect(after.shops[0].draft).toBe(draft)
  expect(after.shops[1].draft).toContain(answer)
  expect((await api('/api/owner/' + result.id + '/request/1', { ...form, version: prior.version })).statusCode).toBe(409)
  expect(send).toHaveBeenCalledOnce()
})

it('accepts skipped questions and closes expired questions', async () => {
  await login()
  const headers = token((await board()).report)
  const submit = async () => (await api('/api/report', { report: 'Odd noise' }, headers)).json()
  const first = await submit()
  const second = await submit()
  const respond = (item: typeof first, answer: string | null) =>
    api('/api/report/' + item.id + '/clarify', { answers: item.followup.questions.map(() => answer ? { other: answer } : null) }, token(item.followup.token))
  expect((await respond(first, null)).statusCode).toBe(200)
  expect((await respond(first, 'Later')).statusCode).toBe(409)
  now += hour
  expect((await respond(second, 'Late answer')).statusCode).toBe(410)
  expect((await board()).tickets.find(t => t.id === first.id)?.clarification?.answer).toBeNull()
})

it('enforces host, origin, sign-in, session separation, logout and scoped links', async () => {
  expect((await api('/api/session', undefined, { host: 'foreign.example' })).statusCode).toBe(400)
  expect((await api('/api/session', {}, { origin: 'http://127.0.0.1:8000' })).statusCode).toBe(403)
  expect((await api('/api/session', {}, { 'x-dispatch': '' })).statusCode).toBe(403)
  expect((await api('/api/session', { password: 'wrong' })).statusCode).toBe(401)
  expect((await api(path + '/retry', {})).statusCode).toBe(401)
  const res = await login()
  expect(res.headers['set-cookie']).toMatch(/bayline_node_demo=.*HttpOnly.*SameSite=Strict/i)
  const headers = token((await ticket()).shops[0].link!)
  expect((await api('/api/quote/FD-107/1', undefined, headers)).statusCode).toBe(403)
  expect((await api('/api/report', { report: 'steering' }, headers)).statusCode).toBe(403)
  const details = await api('/api/quote/FD-107/0', undefined, headers)
  expect(Object.keys(details.json())).toEqual(['shop', 'vehicle', 'request', 'quote'])
  expect(details.json().quote).not.toHaveProperty('raw')
  expect(details.headers['cache-control']).toBe('no-store')
  await api('/api/logout', {})
  expect((await api('/api/owner/board')).statusCode).toBe(401)
})

it('holds the vehicle before inference, sends once, follows up and accepts a revised quote', async () => {
  await login()
  const initial = await board()
  const intake = vi.spyOn(provider.ai, 'intake').mockImplementation(async () => {
    expect((await board()).tickets.some(t => t.hold === 'Steering issue')).toBe(true)
    return null
  })
  const result = await api('/api/report', { report: 'Steering feels off' }, token(initial.report))
  expect(intake).toHaveBeenCalledOnce()
  const { id, hold } = result.json()
  expect(hold).toBe('Steering issue')
  const current = async () => (await board()).tickets.find(t => t.id === id)!
  const request = '/api/owner/' + id + '/request/'
  const { email, name, draft } = (await current()).shops[0]
  expect(draft).toContain('Steering feels off')
  const form = { email, name, draft, version: 2 }
  const send = vi.spyOn(provider, 'send')
  const results = await Promise.all([api(request + '0', form), api(request + '0', form)])
  expect(results.map(r => r.statusCode).sort()).toEqual([200, 409])
  expect(send).toHaveBeenCalledOnce()
  expect((await api(request + '1', { ...form, version: 4 })).statusCode).toBe(409)
  const headers = token((await current()).shops[0].link!)
  now += 24 * hour
  expect((await api('/api/owner/check', {})).json().count).toBeGreaterThan(0)
  expect((await api('/api/owner/check', {})).json().count).toBe(0)
  expect((await current()).alerts.join()).toContain('24h')
  const url = '/api/quote/' + id + '/0'
  const future = { ...quote, dropoff: '2026-12-17T16:00' }
  for (const price of [10000, 10000, 10100]) {
    expect((await api(url, { ...future, price }, headers)).statusCode).toBe(200)
  }
  const t = await current()
  expect(t.shops[0].previous).toHaveLength(1)
  expect(t.alerts.join()).not.toContain('24h')
  expect(t.hold).toBe(hold)
  now += 6 * 24 * hour
  expect((await api(url, undefined, headers)).statusCode).toBe(410)
})

it('checks money, holds, daylight saving time, prep boundaries, tie breaks and spare reservations', () => {
  expect(safety('smoke', true)).toBe('Driver marked urgent')
  expect(safety('smell of gas', false)).toBe('Fuel issue')
  expect(safety('smoke', false)).toBe('Overheating')
  for (const value of ['2026-11-01T01:30', '2026-03-08T02:30', '2026-02-30T10:00']) {
    expect(() => localTime(value, config.zone)).toThrow()
  }
  const [t] = examples(config, now)
  expect(rank(t, now, []).options.map(o => [o.total, o.hours])).toEqual([[68000, 48], [26000, 20]])
  t.spare = 'available'
  t.transfer = 8000
  expect(rank(t, now, []).best).toBe(1)
  t.transfer = 0
  expect(rank(t, now, []).best).toBe(0)
  const other = { id: 'other', booking: { use_spare: true, prep: '2026-12-17T14:30:00Z', job_end: t.job!.end } } as Ticket
  expect(rank(t, now, [other]).spare).toBe('reserved')
  t.spare = 'missing equipment'
  t.job!.start = '2026-12-17T14:00:00Z'
  expect(rank(t, now, []).best).toBe(1)
  t.job!.start = '2026-12-17T13:59:00Z'
  expect(rank(t, now, []).best).toBeNull()
})

it('keeps shop discovery owner-only, protects recipients and locks sent requests', async () => {
  const query = { area: 'Riverside depot' }
  const url = '/api/owner/nearby'
  expect((await api(url, query)).statusCode).toBe(401)
  await login()
  const report = (await api('/api/report', { report: 'Oil leak', ...query }, token((await board()).report))).json()
  const current = async () => (await board()).tickets.find(t => t.id === report.id)!
  const before = await current()
  expect(before.area).toBe(query.area)
  const { searchId, places } = (await api(url, query)).json()
  expect(places.map((p: { estimate: number }) => p.estimate)).toEqual([1500, 4000, 7500])
  const base = '/api/owner/' + report.id
  expect(before.shops).toMatchObject([
    { name: 'Metro Fleet Care', transport: 1500, state: 'draft' },
    { name: 'City Garage', transport: 4000, state: 'draft' },
  ])
  const choice = { searchId, id: 'oak', version: before.version }
  expect((await api(base + '/shop/0', { ...choice, id: 'fake' })).statusCode).toBe(409)
  expect((await api(base + '/shop/0', { ...choice, email: 'fake@example.org' })).statusCode).toBe(422)
  expect((await api(base + '/shop/0', choice)).statusCode).toBe(200)
  const updated = await current()
  const { name, email, draft } = updated.shops[0]
  expect(updated.shops[0]).toMatchObject({ name: 'Oak Street Auto', email: before.shops[0].email, transport: 7500, state: 'draft' })
  expect((await api(base + '/shop/1', { ...choice, version: updated.version })).statusCode).toBe(409)
  expect((await api(base + '/request/0', { version: updated.version, name, email, draft })).statusCode).toBe(200)
  expect((await api(base + '/shop/0', { ...choice, id: 'oak', version: (await current()).version })).statusCode).toBe(409)
})

it('changes the winning shop with transport, rechecks approval and leaves the shop price intact', async () => {
  await login()
  const update = async (costs: number[]) => api(path + '/transport', { version: (await ticket()).version, costs })
  for (const costs of [[-1, 10], [1.5, 0], [1]]) expect((await update(costs)).statusCode).toBe(422)
  await update([7500, 1500])
  expect((await ticket()).plan.options.map(o => o.total)).toEqual([75500, 27500])
  await api(path + '/schedule', { ...schedule, version: (await ticket()).version })
  const previous = await approval()
  expect(previous.index).toBe(0)
  expect((await ticket()).plan.options[0].total).toBe(25500)
  await update([10500, 1500])
  const fresh = await approval()
  expect(fresh.index).toBe(1)
  expect(fresh.fingerprint).not.toBe(previous.fingerprint)
  expect((await api(path + '/approve', previous)).statusCode).toBe(409)
  expect((await api(path + '/approve', fresh)).statusCode).toBe(200)
  expect((await ticket()).booking?.body).toContain('$260')
  expect((await update([0, 0])).statusCode).toBe(409)
})

it('adds shops after two replies, accepts an isolated third quote and books it', async () => {
  const add = path + '/shops'
  expect((await api(add, { name: 'Garage', version: 1 })).statusCode).toBe(401)
  await login()
  const { searchId } = (await api('/api/owner/nearby', { area: 'Riverside depot' })).json()
  const form = { searchId, id: 'city', version: (await ticket()).version }
  expect((await api(add, form)).statusCode).toBe(200)
  expect((await api(add, { ...form, version: (await ticket()).version })).statusCode).toBe(409)
  expect((await api(add, { version: (await ticket()).version, name: 'North Auto' })).statusCode).toBe(200)
  expect((await api(path + '/transport', { version: (await ticket()).version, costs: [7500, 1500, 4000, null] })).statusCode).toBe(200)
  const t = await ticket()
  const { name, draft } = t.shops[2]
  const send = vi.spyOn(provider, 'send').mockRejectedValueOnce(new Uncertain())
  const message = { name, draft, email: t.shops[0].email, version: t.version }
  expect((await api(path + '/request/99', message)).statusCode).toBe(404)
  expect((await api(path + '/request/2', message)).statusCode).toBe(200)
  expect(send).toHaveBeenCalledOnce()
  expect((await api(path + '/reconcile/booking', { sent: true })).statusCode).toBe(409)
  expect((await api(path + '/reconcile/2', { sent: true })).statusCode).toBe(200)
  const headers = token((await ticket()).shops[2].link!)
  const offer = { ...quote, price: 20000, pickup: '2026-12-17T08:00' }
  expect((await api('/api/quote/FD-107/1', offer, headers)).statusCode).toBe(403)
  expect((await api('/api/quote/FD-107/2', offer, headers)).statusCode).toBe(200)
  const best = await approval()
  expect(best.index).toBe(2)
  expect((await ticket()).plan.options[2].total).toBe(24000)
  expect((await api(path + '/approve', best)).statusCode).toBe(200)
  expect((await ticket()).booking?.index).toBe(2)
  expect((await api(add, { version: (await ticket()).version, name: 'Later' })).statusCode).toBe(409)
})

it('removes only current owner drafts and keeps existing signed links attached to the right shop', async () => {
  const remove = path + '/shop/0/remove'
  expect((await api(remove, { version: 1 })).statusCode).toBe(401)
  await login()
  const store = new Store(config)
  const old = store.get('FD-107')
  Object.assign(old.shops[0], { state: 'draft', sent: null, quote: null, message_id: null })
  Reflect.deleteProperty(old, 'nextRequestId')
  for (const shop of old.shops) Reflect.deleteProperty(shop, 'requestId')
  store.save(old)
  store.close()
  const before = await ticket()
  const metro = before.shops[1]
  expect((await api(remove, { version: before.version + 1 })).statusCode).toBe(409)
  expect((await api(path + '/shop/1/remove', { version: before.version })).statusCode).toBe(409)
  expect((await api(remove, { version: before.version })).statusCode).toBe(200)
  const after = await ticket()
  expect(after.shops).toEqual([metro])
  expect(after.plan.best).toBe(0)
  expect(after.history.some(h => h.text.includes('Removed draft for Oak Street Auto'))).toBe(true)
  expect((await api(remove, { version: after.version })).statusCode).toBe(404)
  const headers = token(metro.link!)
  const url = '/api/quote/FD-107/1'
  expect((await api(url, undefined, headers)).json().shop).toBe(metro.name)
  expect((await api(url, { ...quote, price: 21000, pickup: '2026-12-17T08:00' }, headers)).statusCode).toBe(200)
  expect((await ticket()).shops[0].quote?.price).toBe(21000)
  expect((await api(path + '/shops', { name: 'West Garage', version: (await ticket()).version })).statusCode).toBe(200)
  expect((await api(path + '/approve', await approval())).statusCode).toBe(200)
  expect((await api(path + '/shop/2/remove', { version: (await ticket()).version })).statusCode).toBe(409)
})

it('allows an empty list and re-adding a nearby shop without reusing a removed request', async () => {
  await login()
  const { id } = (await api('/api/report', { report: 'Oil leak' }, token((await board()).report))).json()
  const current = async () => (await board()).tickets.find(t => t.id === id)!
  const base = '/api/owner/' + id
  const remove = async (n: number) => api(base + '/shop/' + n + '/remove', { version: (await current()).version })
  for (const n of [0, 1]) expect((await remove(n)).statusCode).toBe(200)
  expect((await current()).shops).toEqual([])
  const { searchId } = (await api('/api/owner/nearby', { area: 'Riverside depot' })).json()
  const add = async () => api(base + '/shops', { version: (await current()).version, searchId, id: 'city' })
  expect((await api(base + '/nearest', { version: (await current()).version, searchId })).statusCode).toBe(200)
  expect((await current()).shops).toEqual([])
  expect((await add()).statusCode).toBe(200)
  expect((await remove(2)).statusCode).toBe(200)
  expect((await add()).statusCode).toBe(200)
  expect((await remove(2)).statusCode).toBe(404)
  expect((await current()).shops).toMatchObject([{ requestId: 3, name: 'City Garage', state: 'draft', transport: 4000 }])
})

it('keeps an in-flight delivery on its shop when an earlier draft is removed', async () => {
  await login()
  const { id } = (await api('/api/report', { report: 'Engine sound' }, token((await board()).report))).json()
  const current = async () => (await board()).tickets.find(t => t.id === id)!
  const base = '/api/owner/' + id
  const { version, shops } = await current()
  const { name, draft, email } = shops[1]
  const statuses: number[] = []
  vi.spyOn(provider, 'send').mockImplementationOnce(async () => {
    for (const requestId of [1, 0]) {
      const result = await api(base + '/shop/' + requestId + '/remove', { version: (await current()).version })
      statuses.push(result.statusCode)
    }
    return 'sent-to-metro'
  })
  expect((await api(base + '/request/1', { version, name, draft, email })).statusCode).toBe(200)
  expect(statuses).toEqual([409, 200])
  const sent = await current()
  expect(sent.shops).toMatchObject([{ name, requestId: 1, message_id: 'sent-to-metro' }])
  expect((await api(base + '/shop/1/remove', { version: sent.version })).statusCode).toBe(409)
  expect((await api(base + '/reply/1', { version: sent.version, raw: 'Reply', quote })).statusCode).toBe(200)
})

it('rejects invalid fields, expired quotes, stale versions and stale plans', async () => {
  await login()
  const original = await approval()
  const headers = token((await ticket()).shops[0].link!)
  for (const price of [0, -10, 4.5, '100', 100000001]) {
    expect((await api('/api/quote/FD-107/0', { ...quote, price }, headers)).statusCode).toBe(422)
  }
  expect((await api(path + '/approve', { ...original, checked: false })).statusCode).toBe(422)
  expect((await api(path + '/schedule', { ...schedule, version: original.version })).statusCode).toBe(200)
  expect((await api(path + '/approve', original)).statusCode).toBe(409)
  const changed = await approval()
  expect(changed.index).toBe(0)
  expect((await api(path + '/approve', { ...changed, fingerprint: original.fingerprint })).statusCode).toBe(409)
  now += 2 * hour
  expect((await api(path + '/approve', changed)).statusCode).toBe(409)
})

it('checks calendar availability and releases the claim on last-minute conflict', async () => {
  await login()
  const change = await api(path + '/schedule', { ...schedule, version: 1 })
  expect(change.statusCode).toBe(200)
  const form = await approval()
  const preview = path + '/availability?version=' + form.version + '&fingerprint=' + form.fingerprint
  vi.spyOn(provider, 'busyCounts').mockRejectedValueOnce(new Error('private')).mockResolvedValue(new Map([[0, 2]]))
  expect((await api(preview)).statusCode).toBe(503)
  expect((await api(preview)).json()).toEqual({ blocked: { 0: 'Overlaps 2 busy calendar events.' }, best: 1 })
  vi.spyOn(provider, 'book').mockRejectedValueOnce(new SlotBusy())
  const send = vi.spyOn(provider, 'send')
  expect((await api(path + '/approve', form)).statusCode).toBe(409)
  expect((await ticket()).booking).toBeNull()
  expect(send).not.toHaveBeenCalled()
  expect((await api(path + '/approve', form)).statusCode).toBe(409)
})

it('runs scheduled checks without an owner click and records each deadline once', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  await login()
  expect((await ticket()).alerts).toEqual([])
  now += 19 * hour
  vi.advanceTimersByTime(120_000)
  const updated = await ticket()
  expect(updated.alerts).toEqual(['Customer job at risk. Decision overdue.'])
  expect(updated.history.filter(h => h.text === updated.alerts[0])).toHaveLength(1)
})

it('blocks overlapping local bookings even when the external calendar is empty', async () => {
  await login()
  const other = (await board()).tickets.find(t => t.id === 'FD-106')!
  const url = '/api/owner/FD-106'
  await api(url + '/reply/0', { version: other.version, raw: 'Confirmed times', quote })
  const updated = (await board()).tickets.find(t => t.id === other.id)!
  const form = { version: updated.version, index: 0, fingerprint: updated.plan.fingerprint, checked: true }
  const book = vi.spyOn(provider, 'book')
  expect((await api(path + '/approve', await approval())).statusCode).toBe(200)
  const preview = url + '/availability?version=' + form.version + '&fingerprint=' + form.fingerprint
  expect((await api(preview)).json()).toEqual({ blocked: { 0: 'Overlaps another repair.' }, best: null })
  expect((await api(url + '/approve', form)).statusCode).toBe(409)
  expect(book).toHaveBeenCalledOnce()
})

it('keeps retries independent, preserves the hold and flags edits after booking', async () => {
  await login()
  const book = vi.spyOn(provider, 'book').mockRejectedValueOnce(new Error('private'))
  const send = vi.spyOn(provider, 'send').mockRejectedValueOnce(new Error('private'))
  const form = await approval()
  await api(path + '/approve', form)
  expect((await ticket()).booking?.state).toBe('calendar_failed')
  expect(send).not.toHaveBeenCalled()
  await api(path + '/retry', {})
  expect((await ticket()).booking?.state).toBe('failed')
  await api(path + '/retry', {})
  expect((await ticket()).booking?.state).toBe('sent')
  expect((await api(path + '/retry', {})).statusCode).toBe(409)
  expect(book).toHaveBeenCalledTimes(2)
  expect(send).toHaveBeenCalledTimes(2)
  const t = await ticket()
  expect(JSON.stringify(t)).not.toContain('private')
  await api(path + '/schedule', { ...schedule, version: t.version })
  expect(await ticket()).toMatchObject({ review: true, hold: 'Brake issue · urgent', booking: t.booking })
})

it('requires owner reconciliation for uncertain mail and interrupted sends', async () => {
  await login()
  vi.spyOn(provider, 'send').mockRejectedValueOnce(new Uncertain())
  await api(path + '/approve', await approval())
  expect((await ticket()).booking?.state).toBe('uncertain')
  expect((await api(path + '/retry', {})).statusCode).toBe(409)
  expect((await api(path + '/reconcile/2', { sent: true })).statusCode).toBe(200)
  expect((await ticket()).booking?.state).toBe('sent')
  await app.close()
  const store = new Store(config)
  const t = store.get('FD-107')
  t.booking!.state = 'booking'
  t.booking!.event_id = null
  t.shops[0].state = 'sending'
  store.save(t)
  store.close()
  app = createApp(config, provider, () => now).app
  await login()
  expect((await ticket()).booking?.state).toBe('calendar_failed')
  expect((await ticket()).shops[0].state).toBe('uncertain')
  await api(path + '/reconcile/0', { sent: false })
  expect((await ticket()).shops[0].state).toBe('failed')
})
