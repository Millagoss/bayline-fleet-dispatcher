import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import staticFiles from '@fastify/static'
import Fastify from 'fastify'
import { Actions } from './dispatch/actions.js'
import { ask, clarify } from './dispatch/clarification.js'
import { root, type Config } from './config.js'
import { rank } from './domain/decision.js'
import { record, sweep } from './dispatch/followup.js'
import * as forms from './domain/models.js'
import { Nearby, search } from './integrations/nearby.js'
import { Providers } from './integrations/providers.js'
import { sessions } from './infrastructure/session.js'
import { Store } from './infrastructure/store.js'
import { createTicket, examples } from './dispatch/tickets.js'
import { utc, type Clock } from './domain/time.js'
import { addShop, link, linkedShop, prepareNearest, receive, removeShop, requireCurrent, reschedule, selectShop, setTransport, views } from './dispatch/workflow.js'

export function createApp(config: Config, provider = new Providers(config), fixedClock?: Clock) {
  const app = Fastify({ logger: false, bodyLimit: 64 * 1024 })
  const nearby = new Nearby(config.mode === 'demo')
  let store: Store
  let actions: Actions
  let clock: Clock
  let timer: NodeJS.Timeout | undefined
  const check = () => sweep(store, clock(), config.lead)

  // Bind the port before opening the live database. This prevents a second worker
  // from treating an in-flight booking as an interrupted operation.
  function initialize() {
    if (timer) return
    store = new Store(config)
    try {
      clock = fixedClock ?? (config.mode === 'demo' ? store.demoClock(config.zone) : Date.now)
      actions = new Actions(store, provider)
      store.transaction(() => {
        const tickets = store.all()
        if (config.mode === 'demo' && !tickets.length) {
          for (const ticket of examples(config, clock())) store.save(ticket)
        }
        for (const ticket of tickets) {
          for (const action of [...ticket.shops, ticket.booking]) {
            if (action?.state === 'booking' || action?.state === 'sending') {
              action.state = action.state === 'sending' ? 'uncertain' : 'calendar_failed'
              record(ticket, clock(), 'Dispatcher', 'Interrupted action. Verify or retry.')
              store.save(ticket)
            }
          }
        }
      })
      check()
      timer = setInterval(() => {
        try { check() } catch { console.error('Reminder check failed. Retrying in one minute.') }
      }, 60_000).unref()
    } catch (error) {
      store.close()
      throw error
    }
  }
  app.addHook('onClose', async () => {
    if (timer) {
      clearInterval(timer)
      store.close()
    }
  })
  const owner = sessions(app, config, () => clock())
  app.addHook('onRequest', async () => initialize())
  app.post('/api/report', async req => {
    store.checkLink('report', req.headers['x-dispatch-link'])
    const { report, urgent, area } = forms.report.parse(req.body)
    const initial = createTicket(config, clock(), report, urgent)
    if (area) initial.area = area
    store.save(initial)
    const result = await provider.ai.intake(report)
    const sample = config.mode === 'demo' ? await nearby.find('Riverside depot') : null
    return store.transaction(() => {
      const ticket = store.get(initial.id)
      if (result) {
        ticket.summary = result.summary
        ticket.source = 'Gemini · ' + result.category
      }
      ticket.requestDraft = result?.draft
      if (sample) prepareNearest(ticket, config, sample, clock())
      record(ticket, clock(), 'Dispatcher', 'Reviewed report · ' + ticket.source)
      ticket.clarification = ask(report, config.mode === 'demo', result?.questions)
      record(ticket, clock(), 'Dispatcher', 'Asked follow-up questions · ' + ticket.clarification.source)
      ticket.version++
      store.save(ticket)
      const followup = {
        ...ticket.clarification, token: store.signature('clarify/' + ticket.id + '/' + ticket.opened),
      }
      return { id: ticket.id, hold: ticket.hold, followup }
    })
  })
  app.post('/api/report/:key/clarify', async req => {
    const { key } = forms.ticketPath.parse(req.params)
    const reply = forms.clarificationReply.parse(req.body)
    const submitted = store.transaction(() => {
      const ticket = store.get(key)
      store.checkLink('clarify/' + key + '/' + ticket.opened, req.headers['x-dispatch-link'])
      const first = ticket.clarification?.answer === undefined
      clarify(ticket, reply, clock())
      store.save(ticket)
      if (first && ticket.clarification?.answer) return { report: ticket.report, answer: ticket.clarification.answer, opened: ticket.opened }
    })
    if (submitted) {
      const result = await provider.ai.summarizeReport(submitted.report, submitted.answer)
      if (result) store.transaction(() => {
        const ticket = store.get(key)
        if (ticket.opened !== submitted.opened || ticket.clarification?.answer !== submitted.answer) return
        ticket.summary = result.summary
        ticket.source = 'Gemini · Driver follow-up'
        store.save(ticket)
      })
    }
    return { ok: true }
  })
  app.get('/api/quote/:key/:index', async req => {
    const { key, index } = forms.shopPath.parse(req.params)
    store.checkLink('quote/' + key + '/' + index, req.headers['x-dispatch-link'])
    const ticket = store.get(key)
    const { name, draft, quote } = linkedShop(ticket, index, clock())
    return {
      shop: name, vehicle: ticket.vehicle, request: draft,
      quote: quote ? { price: quote.price, dropoff: quote.dropoff, pickup: quote.pickup, conditions: quote.conditions } : {},
    }
  })
  app.post('/api/quote/:key/:index', async req => {
    const { key, index } = forms.shopPath.parse(req.params)
    store.checkLink('quote/' + key + '/' + index, req.headers['x-dispatch-link'])
    receive(store, config, key, index, forms.quote.parse(req.body), clock())
    return null
  })

  app.register(async api => {
    api.addHook('onRequest', owner)
    api.get('/board', async () => {
      const now = clock()
      const tickets = views(store, config, now).sort((a, b) => b.opened.localeCompare(a.opened))
      return { tickets, report: link(store, config, 'report'), lead: config.lead, now: utc(now) }
    })
    api.post('/check', async () => ({ count: check() }))
    api.post('/nearby', async req => nearby.find(search.parse(req.body).area))
    api.post('/:key/nearest', async req => {
      const { key } = forms.ticketPath.parse(req.params)
      const { version, searchId } = forms.nearest.parse(req.body)
      const result = nearby.results(searchId)
      store.transaction(() => {
        const ticket = store.get(key)
        requireCurrent(ticket, version)
        if (prepareNearest(ticket, config, result, clock())) {
          ticket.version++
          store.save(ticket)
        }
      })
      return null
    })
    api.post('/:key/shops', async req => {
      const { key } = forms.ticketPath.parse(req.params)
      const form = forms.newShop.parse(req.body)
      addShop(store, config, key, form.version, 'name' in form ? form.name : nearby.pick(form.searchId, form.id), clock())
      return null
    })
    api.post('/:key/shop/:index/remove', async req => {
      const { key, index } = forms.shopPath.parse(req.params)
      const { version } = forms.removeDraft.parse(req.body)
      removeShop(store, config, key, index, version, clock())
      return null
    })
    api.post('/:key/shop/:index', async req => {
      const { key, index } = forms.shopPath.parse(req.params)
      const { version, searchId, id } = forms.selectPlace.parse(req.body)
      selectShop(store, config, key, index, version, nearby.pick(searchId, id), clock())
      return null
    })
    api.post('/:key/transport', async req => {
      const { version, costs } = forms.transport.parse(req.body)
      setTransport(store, config, forms.ticketPath.parse(req.params).key, version, costs, clock())
      return null
    })
    api.post('/:key/schedule', async req => {
      reschedule(store, config, forms.ticketPath.parse(req.params).key, forms.schedule.parse(req.body), clock())
      return null
    })
    api.post('/:key/request/:index', async req => {
      const { key, index } = forms.shopPath.parse(req.params)
      await actions.sendRequest(key, index, forms.requestEmail.parse(req.body), clock())
      return null
    })
    api.post('/:key/reply/:index', async req => {
      const { key, index } = forms.shopPath.parse(req.params)
      const { quote, raw, version } = forms.reviewed.parse(req.body)
      receive(store, config, key, index, quote, clock(), raw, version)
      return null
    })
    api.post('/extract', async req => provider.ai.extract(forms.reply.parse(req.body).raw, clock()))
    api.get('/:key/explain', async req => {
      const ticket = store.get(forms.ticketPath.parse(req.params).key)
      return provider.ai.explain(rank(ticket, clock(), store.all()))
    })
    api.get('/:key/availability', async req => {
      const { version, fingerprint } = forms.preview.parse(req.query)
      return actions.availability(forms.ticketPath.parse(req.params).key, version, fingerprint, clock())
    })
    api.post('/:key/approve', async req => {
      await actions.approve(forms.ticketPath.parse(req.params).key, forms.approval.parse(req.body), clock())
      return null
    })
    api.post('/:key/retry', async req => {
      await actions.retry(forms.ticketPath.parse(req.params).key, clock())
      return null
    })
    api.post('/:key/reconcile/:index', async req => {
      const { key, index } = forms.deliveryPath.parse(req.params)
      actions.reconcile(key, index, forms.resolution.parse(req.body).sent, clock())
      return null
    })
  }, { prefix: '/api/owner' })

  const web = resolve(root, 'web/dist')
  if (existsSync(web)) app.register(staticFiles, { root: web, cacheControl: false })
  return { app, initialize }
}
