import { createHash } from 'node:crypto'
import type { Option, Plan, Ticket } from './models.js'
import { hour, instant } from './time.js'

const holds: [RegExp, string][] = [
  [/brak|breaks? (grind|fail)|stopping|grinding/i, 'Brake issue'],
  [/steer|pulls? (to the )?(left|right)/i, 'Steering issue'],
  [/gasoline|fuel|gas (smell|leak)|smell.*gas/i, 'Fuel issue'],
  [/over.?heat|steam|smoke|temperature warning/i, 'Overheating'],
]

export function safety(report: string, urgent: boolean): string {
  if (urgent) return 'Driver marked urgent'
  return safetyReasons(report)[0] ?? 'Pending safety review'
}

export function safetyReasons(report: string): string[] {
  return holds.filter(([pattern]) => pattern.test(report)).map(([, reason]) => reason)
}

export function overlaps(start: number, end: number, from: string, until: string): boolean {
  return instant(from) < end && instant(until) > start
}

export function bestShop(ticket: Ticket, options: Option[]): number | null {
  const pickup = (option: Option) => instant(ticket.shops[option.index].quote!.pickup)
  return options.filter(o => o.covered)
    .sort((a, b) => a.total - b.total || pickup(a) - pickup(b))[0]?.index ?? null
}

function durationHours(elapsed: number) {
  const hours = elapsed / 1000 / 3600
  // Round exact halfway cases to even. Only odd quarter hours are
  // exactly representable binary ties at one decimal place (1.25 becomes 1.2).
  if (Number.isInteger(hours * 4) && !Number.isInteger(hours * 2)) return Math.round(hours * 5) / 5
  return Number(hours.toFixed(1))
}

// Preserve saved plan fingerprints by using sorted keys, consistent spacing and decimal hours.
function planJson(value: unknown, key = ''): string {
  if (Array.isArray(value)) return '[' + value.map(item => planJson(item)).join(', ') + ']'
  if (value && typeof value === 'object') {
    const fields = Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1)
    return '{' + fields.map(([k, v]) => JSON.stringify(k) + ': ' + planJson(v, k)).join(', ') + '}'
  }
  if (key === 'hours') return Number(value).toFixed(1)
  return JSON.stringify(value).replace(/[^\x20-\x7e]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
}

export function rank(ticket: Ticket, now: number, tickets: Ticket[]): Plan {
  const start = ticket.job && instant(ticket.job.start)
  let spare: Plan['spare'] = ticket.spare
  if (start !== null && spare === 'available' && tickets.some(({ id, booking }) =>
    id !== ticket.id && booking?.use_spare && booking.prep && booking.job_end &&
    overlaps(start - hour, instant(ticket.job!.end), booking.prep, booking.job_end))) {
    spare = 'reserved'
  }
  const options: Option[] = []
  for (const [index, { quote }] of ticket.shops.entries()) {
    if (!quote) continue
    const shop = ticket.shops[index]
    const pickup = instant(quote.pickup)
    const late = start !== null && pickup + hour > start
    const expired = instant(quote.dropoff) <= now
    const use_spare = late && spare === 'available'
    const extra = use_spare ? ticket.transfer : late ? ticket.impact : 0
    let reason: string
    if (expired) reason = 'Drop-off has passed. Request a new time.'
    else if (use_spare) reason = 'Move the job to Van 12. It is free for prep and the full visit.'
    else if (late) reason = 'Pickup is too late. Van 12 is ' + spare + '.'
    else if (ticket.job) reason = ticket.vehicle + ' can cover the job after the 1-hour prep buffer and safety clearance.'
    else reason = 'No job scheduled. Compare repair prices.'
    options.push({
      index, covered: !expired && (!late || use_spare), use_spare, reason, extra,
      total: quote.price + (shop.transport ?? 0) + extra, hours: durationHours(pickup - instant(ticket.opened)),
    })
  }
  const plan = { options, best: bestShop(ticket, options), spare }
  return { ...plan, fingerprint: createHash('sha256').update(planJson(plan)).digest('hex') }
}
