import type { Ticket } from '../domain/models.js'
import type { Store } from '../infrastructure/store.js'
import { hour, instant, utc } from '../domain/time.js'

export function record(ticket: Ticket, now: number, actor: string, text: string) {
  ticket.history.unshift({ time: utc(now), actor, text })
}

export function deadline(ticket: Ticket, lead: number): string {
  const origin = ticket.job?.start ?? ticket.opened
  const due = utc(instant(origin) + (ticket.job ? -lead : 24) * hour)
  // Preserve the last three fractional digits on existing reminders.
  const fraction = origin.match(/\.(\d{6})/)?.[1]
  return fraction ? due.slice(0, 19) + '.' + fraction + '+00:00' : due
}

export function refresh(ticket: Ticket, now: number, lead: number): number {
  const alerts = new Map<string, string>()
  if (!ticket.booking) {
    const due = deadline(ticket, lead)
    if (now >= instant(due)) alerts.set(due, ticket.job ? 'Customer job at risk. Decision overdue.' : 'Approval overdue.')
    for (const shop of ticket.shops) {
      if (shop.sent && !shop.quote && now >= instant(shop.sent) + 24 * hour) {
        alerts.set(shop.sent + shop.email + (shop.requestId < 2 ? '' : '/' + shop.requestId), 'Follow up with ' + shop.name + ' after 24h without a reply.')
      }
    }
  }
  let count = 0
  for (const [key, message] of alerts) {
    if (ticket.notified.includes(key)) continue
    ticket.notified.push(key)
    record(ticket, now, 'Dispatcher', message)
    count++
  }
  ticket.alerts = [...alerts.values()]
  return count
}

export function sweep(store: Store, now: number, lead: number): number {
  return store.transaction(() => {
    let count = 0
    for (const ticket of store.all()) {
      const previous = ticket.alerts
      const added = refresh(ticket, now, lead)
      count += added
      if (added || JSON.stringify(previous) !== JSON.stringify(ticket.alerts)) store.save(ticket)
    }
    return count
  })
}
