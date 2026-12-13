import { isDeepStrictEqual } from 'node:util'
import type { Config } from '../config.js'
import { rank } from '../domain/decision.js'
import { deadline, record, refresh } from './followup.js'
import { RequestError, type QuoteInput, type Schedule, type Shop, type Ticket } from '../domain/models.js'
import type { Store } from '../infrastructure/store.js'
import type { Result } from '../integrations/nearby.js'
import { hour, instant, localTime } from '../domain/time.js'

export const dollars = (cents: number) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })

export function link(store: Store, config: Config, subject: string) {
  return config.base + '/#' + subject + '/' + store.signature(subject)
}

function openLink(ticket: Ticket, shop: Shop, now: number) {
  const sent = shop.sent
  return sent && !ticket.booking && now < instant(sent) + 7 * 24 * hour
}

export function linkedShop(ticket: Ticket, requestId: number, now: number) {
  const shop = ticket.shops.find(s => s.requestId === requestId)
  if (!shop || !openLink(ticket, shop, now)) throw new RequestError(410, 'This quote link has closed.')
  return shop
}

export function requireCurrent(ticket: Ticket, version: number) {
  if (ticket.version !== version) throw new RequestError(409, 'This ticket changed. Reopen it to review the latest plan.')
  if (ticket.booking) throw new RequestError(409, 'This plan is locked.')
}

export function views(store: Store, config: Config, now: number) {
  const tickets = store.all()
  return tickets.map(ticket => ({
    ...ticket, deadline: deadline(ticket, config.lead),
    plan: ticket.booking?.plan ?? rank(ticket, now, tickets),
    shops: ticket.shops.map(shop => ({
      ...shop, linkActive: Boolean(openLink(ticket, shop, now)),
      link: config.mode === 'demo' && openLink(ticket, shop, now) ? link(store, config, 'quote/' + ticket.id + '/' + shop.requestId) : null,
    })),
  }))
}

function change(store: Store, config: Config, ticket: Ticket, now: number, actor: string, text: string) {
  ticket.version++
  record(ticket, now, actor, text)
  if (!ticket.booking) {
    const plan = rank(ticket, now, store.all())
    const top = plan.options.find(o => o.index === plan.best)
    if (top) {
      const name = ticket.shops[top.index].name
      record(ticket, now, 'Dispatcher', name + ' leads at ' + dollars(top.total) + '. ' + top.reason)
    } else if (plan.options.length) {
      record(ticket, now, 'Dispatcher', 'No feasible plan. Adjust the schedule or request another quote.')
    }
  }
  refresh(ticket, now, config.lead)
  store.save(ticket)
}

function draftShop(ticket: Ticket, config: Config, name: string, place?: Shop['place']) {
  const requestId = ticket.nextRequestId++
  const email = config.mode === 'live' ? config.inboxes[requestId % config.inboxes.length] : 'shop' + (requestId + 1) + '@fleet.example'
  const base = ticket.requestDraft || ('Please quote a repair for ' + ticket.vehicle + '. Driver report: ' + ticket.report +
    '\n\nPlease include the full price, drop-off, earliest pickup and any conditions.')
  const answer = ticket.clarification?.answer
  const draft = base + (answer ? '\n\nDriver follow-up:\n' + answer : '')
  ticket.shops.push({ requestId, name, email, draft, place, transport: place?.estimate, state: 'draft', sent: null, quote: null, message_id: null })
}

export function prepareNearest(ticket: Ticket, config: Config, result: Result, now: number) {
  // A removed draft is an owner decision. Never refill the list on a later search.
  if (ticket.nextRequestId || ticket.booking || !result.places.length) return false
  for (const place of result.places.slice(0, 2)) {
    draftShop(ticket, config, place.name, { ...place, origin: result.origin })
  }
  record(ticket, now, 'Dispatcher', 'Prepared nearest shop drafts · ' + ticket.shops.map(s => s.name).join(', '))
  return true
}

export function addShop(store: Store, config: Config, key: string, version: number,
  selection: string | NonNullable<Shop['place']>, now: number) {
  store.transaction(() => {
    const ticket = store.get(key)
    requireCurrent(ticket, version)
    const place = typeof selection === 'string' ? undefined : selection
    const name = typeof selection === 'string' ? selection : selection.name
    if (ticket.shops.some(s => s.place && place ? s.place.id === place.id : s.name.toLowerCase() === name.toLowerCase())) {
      throw new RequestError(409, 'This shop already has a request on this ticket.')
    }
    draftShop(ticket, config, name, place)
    change(store, config, ticket, now, 'Owner', 'Added request for ' + name + (place ? ' · transport ' + dollars(place.estimate) : ''))
  })
}

export function removeShop(store: Store, config: Config, key: string, requestId: number, version: number, now: number) {
  store.transaction(() => {
    const ticket = store.get(key)
    requireCurrent(ticket, version)
    const index = ticket.shops.findIndex(s => s.requestId === requestId)
    const shop = ticket.shops[index]
    if (!shop) throw new RequestError(404, 'Request not found.')
    if (shop.state !== 'draft' || shop.sent || shop.quote) throw new RequestError(409, 'Only unsent drafts can be removed.')
    ticket.shops.splice(index, 1)
    change(store, config, ticket, now, 'Owner', 'Removed draft for ' + shop.name)
  })
}

export function selectShop(store: Store, config: Config, key: string, index: number, version: number,
  place: NonNullable<Shop['place']>, now: number) {
  store.transaction(() => {
    const ticket = store.get(key)
    requireCurrent(ticket, version)
    const shop = ticket.shops.find(s => s.requestId === index)
    if (shop?.state !== 'draft') throw new RequestError(409, 'Only unsent drafts can change shops.')
    if (ticket.shops.some(s => s !== shop && (s.place?.id === place.id || (!s.place && s.name === place.name)))) {
      throw new RequestError(409, 'That shop is already on the other request.')
    }
    Object.assign(shop, { place, name: place.name, transport: place.estimate })
    change(store, config, ticket, now, 'Owner', 'Selected ' + place.name + ' · ' + place.distance + ' km · transport ' + dollars(place.estimate))
  })
}

export function setTransport(store: Store, config: Config, key: string, version: number, costs: (number | null)[], now: number) {
  store.transaction(() => {
    const ticket = store.get(key)
    requireCurrent(ticket, version)
    if (costs.length !== ticket.shops.length) throw new RequestError(422, 'Check costs for every request.')
    ticket.shops.forEach((s, i) => { s.transport = costs[i] ?? undefined })
    change(store, config, ticket, now, 'Owner', 'Updated transport · ' +
      ticket.shops.map(s => s.name + ' ' + (s.transport === undefined ? 'unset' : dollars(s.transport))).join(' · '))
  })
}

export function receive(store: Store, config: Config, key: string, index: number,
  quote: QuoteInput, now: number, raw = '', version?: number) {
  store.transaction(() => {
    const ticket = store.get(key)
    if (version !== undefined) requireCurrent(ticket, version)
    const shop = version === undefined ? linkedShop(ticket, index, now) : ticket.shops.find(s => s.requestId === index)
    if (!shop?.sent) throw new RequestError(409, 'Send the request first.')
    const dropoff = localTime(quote.dropoff, config.zone)
    const pickup = localTime(quote.pickup, config.zone)
    if (instant(dropoff) <= now || instant(dropoff) >= instant(pickup)) {
      throw new RequestError(422, 'Drop-off must be in the future and before pickup.')
    }
    const value = { ...quote, dropoff, pickup, raw, source: raw ? 'Owner reviewed' : 'Shop form' }
    if (isDeepStrictEqual(shop.quote, value)) return
    if (shop.quote) (shop.previous ??= []).push(shop.quote)
    shop.quote = value
    change(store, config, ticket, now, raw ? 'Owner' : shop.name, 'Quote from ' + shop.name + ' · ' + dollars(quote.price))
  })
}

export function reschedule(store: Store, config: Config, key: string, form: Schedule, now: number) {
  store.transaction(() => {
    const ticket = store.get(key)
    if (ticket.version !== form.version) throw new RequestError(409, 'Refresh this ticket before editing.')
    const { spare, transfer, impact, job } = form
    ticket.job = null
    if (job) {
      const start = localTime(job.start, config.zone)
      const end = localTime(job.end, config.zone)
      if (instant(start) <= now || instant(start) >= instant(end)) {
        throw new RequestError(422, 'Choose a future job with an end after the start.')
      }
      ticket.job = { name: job.name, start, end }
    }
    Object.assign(ticket, { transfer, impact, spare })
    let action = 'Updated job plan · Van 12 ' + spare + ' · transfer $' + transfer / 100 + ' · impact $' + impact / 100
    if (ticket.booking) {
      ticket.review = true
      action = 'Schedule changed after approval. Review assignment manually. Booking unchanged.'
    }
    change(store, config, ticket, now, 'Owner', action)
  })
}
