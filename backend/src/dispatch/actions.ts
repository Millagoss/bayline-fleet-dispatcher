import { createHash } from 'node:crypto'
import { bestShop, overlaps, rank } from '../domain/decision.js'
import { shopEmail } from '../integrations/email.js'
import { record, refresh } from './followup.js'
import { RequestError, type Approval, type RequestEmail, type Ticket } from '../domain/models.js'
import { Conflict, Providers, SlotBusy, Uncertain, type Windows } from '../integrations/providers.js'
import type { Store } from '../infrastructure/store.js'
import { displayTime, hour, instant, utc } from '../domain/time.js'
import { dollars, link, requireCurrent } from './workflow.js'

function reserved(start: string, end: string, tickets: Ticket[]) {
  return tickets.some(({ booking }) => booking && overlaps(instant(start), instant(end),
    booking.event.start.dateTime, booking.event.end.dateTime))
}

export class Actions {
  constructor(private store: Store, private provider: Providers) {}

  // Each external action has a durable claim and a separate result. No transaction waits for the network.
  private update(key: string, work: (ticket: Ticket) => void) {
    this.store.transaction(() => {
      const ticket = this.store.get(key)
      work(ticket)
      this.store.save(ticket)
    })
  }

  private async deliver(recipient: string, subject: string, body: string, key: string, html: string) {
    try {
      const id = await this.provider.send(recipient, subject, body, key, html)
      return { state: 'sent', message_id: id } as const
    } catch (error) {
      return { state: error instanceof Uncertain ? 'uncertain' : 'failed', message_id: null } as const
    }
  }

  async sendRequest(key: string, index: number, form: RequestEmail, now: number) {
    const config = this.provider.config
    const email = form.email.toLowerCase()
    if (config.mode === 'live' && !config.inboxes.includes(email)) throw new RequestError(403, 'Use a configured test inbox.')
    this.update(key, ticket => {
      requireCurrent(ticket, form.version)
      const shop = ticket.shops.find(s => s.requestId === index)
      if (!shop) throw new RequestError(404, 'Request not found.')
      if (shop.place && form.name !== shop.name) throw new RequestError(409, 'Select a new shop before changing this request.')
      if (!['draft', 'failed'].includes(shop.state)) throw new RequestError(409, 'This request was already processed.')
      if (ticket.shops.some(s => s !== shop && s.name.toLowerCase() === form.name.toLowerCase() &&
        !(s.place && shop.place && s.place.id !== shop.place.id))) {
        throw new RequestError(409, 'This shop already has a request on this ticket.')
      }
      Object.assign(shop, { name: form.name, email, draft: form.draft, state: 'sending' })
      ticket.version++
      record(ticket, now, 'Owner', 'Approved request to ' + form.name)
    })
    const url = link(this.store, config, 'quote/' + key + '/' + index)
    const body = form.draft + '\n\nSubmit or update your quote within 7 days. Open this private link on the computer running Bayline:\n' + url
    const result = await this.deliver(email, 'Repair estimate · ' + form.name + ' · ' + key, body, key + '-' + index,
      shopEmail(key, form.name, form.draft, url))
    this.update(key, ticket => {
      const shop = ticket.shops.find(s => s.requestId === index)!
      Object.assign(shop, result, { sent: result.state === 'sent' ? utc(now) : null })
      ticket.version++
      record(ticket, now, 'Dispatcher', 'Request to ' + shop.name + ' · ' + result.state + ' ' + (result.message_id ?? ''))
    })
  }

  async availability(key: string, version: number, fingerprint: string, now: number) {
    const ticket = this.store.get(key)
    requireCurrent(ticket, version)
    const all = this.store.all()
    const plan = rank(ticket, now, all)
    if (plan.fingerprint !== fingerprint) throw new RequestError(409, 'Coverage changed. Review the latest plan.')
    const windows: Windows = new Map()
    const blocked: Record<number, string> = {}
    for (const { index, covered } of plan.options) {
      if (!covered) continue
      const { dropoff, pickup } = ticket.shops[index].quote!
      if (reserved(dropoff, pickup, all)) blocked[index] = 'Overlaps another repair.'
      else windows.set(index, [dropoff, pickup])
    }
    try {
      for (const [index, count] of await this.provider.busyCounts(windows)) {
        if (count) blocked[index] = 'Overlaps ' + count + ' busy calendar event' + (count === 1 ? '.' : 's.')
      }
    } catch {
      throw new RequestError(503, 'Could not check Google Calendar. Try again.')
    }
    return { blocked, best: bestShop(ticket, plan.options.filter(o => !blocked[o.index])) }
  }

  async approve(key: string, form: Approval, now: number) {
    const { zone, lead } = this.provider.config
    this.update(key, ticket => {
      requireCurrent(ticket, form.version)
      if (ticket.shops.some(s => s.state === 'sending' || s.state === 'uncertain')) {
        throw new RequestError(409, 'Resolve outstanding sends first.')
      }
      const all = this.store.all()
      const plan = rank(ticket, now, all)
      const option = plan.options.find(o => o.index === form.index && o.covered)
      if (plan.fingerprint !== form.fingerprint || !option) {
        throw new RequestError(409, 'Coverage changed or no slot is feasible. Review the job.')
      }
      const shop = ticket.shops[form.index]
      const { dropoff, pickup, price } = shop.quote!
      if (reserved(dropoff, pickup, all)) throw new RequestError(409, 'Repair calendar busy. Request a different slot.')
      ticket.booking = {
        index: form.index, plan, use_spare: option.use_spare,
        event: {
          id: createHash('sha256').update('dispatch-' + key).digest('hex').slice(0, 32),
          summary: ticket.vehicle + ' repair · ' + shop.name + ' · ' + key,
          start: { dateTime: dropoff, timeZone: zone }, end: { dateTime: pickup, timeZone: zone },
        },
        prep: ticket.job ? utc(instant(ticket.job.start) - hour) : null, job_end: ticket.job?.end ?? null,
        state: 'booking', event_id: null, message_id: null,
        body: 'Confirming ' + ticket.vehicle + ' repair for ' + dollars(price) + '. Drop-off ' +
          displayTime(dropoff, zone) + '. Pickup ' + displayTime(pickup, zone) + '. Please confirm receipt.',
      }
      ticket.version++
      record(ticket, now, 'Owner', 'Approved ' + shop.name + ' · checked slot and driver · assignment ' +
        (option.use_spare ? 'Van 12' : ticket.vehicle))
      refresh(ticket, now, lead)
    })
    await this.complete(key, now)
  }

  async retry(key: string, now: number) {
    this.update(key, ticket => {
      const booking = ticket.booking
      if (!booking || !['calendar_failed', 'failed'].includes(booking.state)) {
        throw new RequestError(409, 'There is no failed action to retry.')
      }
      booking.state = booking.event_id ? 'sending' : 'booking'
      record(ticket, now, 'Owner', 'Retry ' + booking.state)
    })
    await this.complete(key, now)
  }

  private async complete(key: string, now: number) {
    const ticket = this.store.get(key)
    const booking = ticket.booking!
    if (!booking.event_id) {
      let eventId: string
      try {
        eventId = await this.provider.book(booking.event)
      } catch (error) {
        const conflict = error instanceof Conflict
        let message = 'Calendar unavailable. Retry to reconcile this event.'
        if (conflict) message = error instanceof SlotBusy
          ? 'Calendar busy between drop-off and pickup. Ask the shop for a different time.'
          : 'The existing calendar event was changed or cancelled. Check it before retrying.'
        this.update(key, current => {
          if (conflict) {
            current.booking = null
            current.version++
            refresh(current, now, this.provider.config.lead)
          } else current.booking!.state = 'calendar_failed'
          record(current, now, 'Dispatcher', message)
        })
        if (conflict) throw new RequestError(409, message)
        return
      }
      this.update(key, current => {
        current.booking!.event_id = eventId
        current.booking!.state = 'sending'
        record(current, now, 'Dispatcher', 'Calendar event created · ' + eventId)
      })
    }
    const shop = ticket.shops[booking.index]
    const result = await this.deliver(shop.email, 'Booking · ' + key, booking.body, key, shopEmail(key, shop.name, booking.body))
    this.update(key, current => {
      Object.assign(current.booking!, result)
      record(current, now, 'Dispatcher', 'Confirmation · ' + result.state + ' ' + (result.message_id ?? ''))
    })
  }

  reconcile(key: string, index: number | 'booking', sent: boolean, now: number) {
    this.update(key, ticket => {
      // Older two-shop boards used 2 for the booking confirmation.
      const shop = ticket.shops.find(s => s.requestId === index)
      const booking = index === 'booking' || (index === 2 && !shop && ticket.nextRequestId === 2)
      const action = booking ? ticket.booking : shop
      if (!action || action.state !== 'uncertain') throw new RequestError(409, 'Only uncertain mail can be reconciled.')
      action.state = sent ? 'sent' : 'failed'
      if (shop && sent) shop.sent = utc(now)
      ticket.version++
      record(ticket, now, 'Owner', 'Checked Sent mail · marked ' + action.state)
    })
  }
}
