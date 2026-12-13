import { randomBytes } from 'node:crypto'
import type { Config } from '../config.js'
import { safety } from '../domain/decision.js'
import { record } from './followup.js'
import type { Ticket } from '../domain/models.js'
import { hour, utc, weekday } from '../domain/time.js'

export function createTicket(config: Config, now: number, report: string, urgent: boolean,
  id = randomBytes(4).toString('hex'), names: string[] = []): Ticket {
  const start = weekday(now, config.zone, 4, 11, 21)
  const ticket: Ticket = {
    id, version: 1, vehicle: 'Van 07', driver: 'Daniel Brooks', report, opened: utc(now),
    hold: safety(report, urgent), summary: report, source: 'Safety rules',
    job: { name: 'Riverside HVAC service', start: utc(start), end: utc(start + 2 * hour) },
    transfer: 0, impact: 50000, spare: 'busy',
    nextRequestId: names.length,
    shops: names.map((name, index) => ({
      requestId: index, name, email: config.inboxes[index] ?? 'shop' + (index + 1) + '@fleet.example',
      state: 'draft', sent: null, quote: null, draft: '', message_id: null,
    })),
    history: [], notified: [], alerts: [], booking: null, review: false,
  }
  record(ticket, now, 'Driver', 'Reported an issue. Vehicle held · ' + ticket.hold)
  return ticket
}

export function examples(config: Config, now: number): Ticket[] {
  const pair = ['Oak Street Auto', 'Metro Fleet Care']
  const main = createTicket(config, now, 'Brakes grinding and pulling left when stopping.', true, 'FD-107', pair)
  main.hold = 'Brake issue · urgent'
  main.source = 'Sample report'
  main.summary = 'Grinding brakes and a pull to the left when stopping.'
  const start = Date.parse(main.job!.start)
  for (const shop of main.shops) {
    const early = shop.name === 'Metro Fleet Care'
    shop.state = 'sent'
    shop.sent = utc(now)
    shop.message_id = 'sample'
    shop.quote = {
      price: early ? 26000 : 18000, dropoff: utc(start - 21 * hour),
      pickup: utc(start + (early ? -3 : 25) * hour),
      conditions: early ? 'Includes priority service.' : 'Includes parts and labor.',
      source: 'Sample quote', raw: '',
    }
    shop.draft = 'Please quote brake inspection and repair. ' + main.report
    record(main, now, shop.name, 'Sample quote received')
  }
  const other = createTicket(config, now - 26 * hour, 'Air conditioning blows warm air.', false, 'FD-106', pair)
  Object.assign(other, { vehicle: 'Van 03', driver: 'Maya Chen', job: null, source: 'Sample report' })
  Object.assign(other.shops[0], { state: 'sent', sent: other.opened, message_id: 'sample' })
  for (const shop of other.shops) shop.draft = 'Please quote air conditioning service for Van 03, including pickup time.'
  record(other, now - 25 * hour, 'Owner', 'Sample request sent to Oak Street Auto')
  return [main, other]
}
