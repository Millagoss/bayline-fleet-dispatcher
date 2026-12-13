export type Session = { active: boolean; protected: boolean; mode: 'demo' | 'live'; zone: string; now: string }
type Observation = { question: string; options: string[]; response?: string | null }
type Followup = { source: 'Gemini' | 'Demo' | 'Template'; questions?: Observation[]; question?: string }
export type ReportReceipt = { id: string; hold: string; followup?: Followup & { token: string; questions: Observation[] } }
export type Quote = { price: number; dropoff: string; pickup: string; conditions: string; raw?: string; source?: string }
export type Shop = {
  requestId: number
  place?: Place & { origin: string }; transport?: number
  name: string; email: string; draft: string; state: string; link: string | null; linkActive: boolean
  quote: Quote | null; sent: string | null; message_id: string | null
}
export type Option = {
  index: number; covered: boolean; use_spare: boolean; reason: string; total: number; extra: number; hours: number
}
export type Availability = { blocked: Partial<Record<number, string>>; best: number | null }
export type Ticket = {
  nextRequestId: number
  area?: string
  id: string; version: number; vehicle: string; driver: string; opened: string; hold: string
  report: string; summary: string; source: string; shops: Shop[]; alerts: string[]; deadline: string
  clarification?: Followup & { answer?: string | null; concern?: string }
  job: { name: string; start: string; end: string } | null; impact: number; transfer: number; spare: string
  history: { actor: string; time: string; text: string }[]
  plan: { options: Option[]; best: number | null; fingerprint: string; spare: string }
  booking: null | {
    index: number; use_spare: boolean; state: string; event_id: string | null; message_id: string | null
    event: { summary: string; start: { dateTime: string }; end: { dateTime: string } }; body: string
  }
  review: boolean
}
export type BoardData = { tickets: Ticket[]; report: string; lead: number; now: string }
export type Place = { id: string; name: string; address: string; distance: number; estimate: number }
export type Mutate = (path: string, body: unknown, message: string) => Promise<boolean>

export async function api<T = void>(path: string, body?: unknown, link?: string): Promise<T> {
  const response = await fetch('/api/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Dispatch': '1', ...(link ? { 'X-Dispatch-Link': link } : {}) },
    body: JSON.stringify(body),
  })
  const result = await response.json()
  if (!response.ok) {
    const detail = result.detail
    throw new Error(typeof detail === 'string' ? detail : detail?.[0]?.msg || 'Check your inputs and try again.')
  }
  return result
}

export const money = (cents: number) => new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', minimumFractionDigits: cents % 100 ? 2 : 0,
}).format(cents / 100)

export const cents = (value: FormDataEntryValue | null) => Math.round(Number(value) * 100)

export function date(value: string, zone: string, mode: 'short' | 'time' | 'input' | 'full' = 'short') {
  const d = new Date(value)
  if (mode === 'input') {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit',
      day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d)
    const part = (type: string) => parts.find(p => p.type === type)?.value
    return [part('year'), part('month'), part('day')].join('-') + 'T' + part('hour') + ':' + part('minute')
  }
  return d.toLocaleString('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit',
    ...(mode !== 'time' ? {weekday: 'short'} : {}),
    ...(mode === 'full' ? {month: 'short', day: 'numeric'} : {}) })
}

export const status = (t: Ticket) => t.review ? 'Review changes' :
  t.booking ? t.booking.state === 'sent' ? 'Booked' : 'Check booking' :
  t.alerts.length ? 'Overdue' : t.plan.options.length ? t.plan.best === null ? 'At risk' : 'Review plan' :
  t.shops.some(s => s.sent) ? 'Awaiting quote' : 'New report'
