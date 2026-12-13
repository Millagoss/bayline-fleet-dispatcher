import { z } from 'zod'

export type Place = { id: string; name: string; address: string; distance: number; estimate: number }

export class RequestError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const version = z.int().positive()
const cost = z.int().min(0).max(100_000_000)
const shop = z.int().nonnegative()
const shopIndex = z.string().regex(/^(0|[1-9]\d*)$/).transform(Number).pipe(shop)
const shopName = z.string().trim().min(2).max(80).regex(/^[^\r\n]+$/)
const local = z.string().trim().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,6})?)?$/)
const raw = z.string().trim().min(3).max(3000)
export const email = z.string().trim().max(160).regex(/^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/)
export const login = z.strictObject({ password: z.string().max(512) })
export const report = z.strictObject({
  area: z.string().trim().max(140).regex(/^[^\r\n]*$/).optional(),
  report: z.string().trim().min(4).max(1600), urgent: z.boolean().default(false),
})
export const selectPlace = z.strictObject({ version, searchId: z.uuid(), id: z.string().min(1).max(60) })
export const newShop = z.union([selectPlace, z.strictObject({ version, name: shopName })])
export const nearest = selectPlace.pick({ version: true, searchId: true })
export const removeDraft = z.strictObject({ version })
export const transport = z.strictObject({ version, costs: z.array(cost.nullable()).min(1) })
const observation = z.string().trim().min(1).max(320)
const optionIndex = z.int().nonnegative()
const selection = z.strictObject({
  choices: z.array(optionIndex).min(1).max(6).refine(ids => new Set(ids).size === ids.length),
  other: observation.optional(),
})
export const clarificationReply = z.union([
  z.strictObject({ answers: z.array(z.union([selection, optionIndex, z.strictObject({ other: observation })]).nullable()).min(3).max(5) }),
  // Existing single-question receipts stay usable until they expire.
  z.strictObject({ answer: observation.nullable() }),
])
export type ClarificationReply = z.infer<typeof clarificationReply>
export type Clarification = {
  question?: string
  questions?: { question: string; options: string[]; response?: string | null }[]
  source: 'Gemini' | 'Demo' | 'Template'
  answer?: string | null
  concern?: string
}
export const requestEmail = z.strictObject({
  version, name: shopName,
  email, draft: z.string().trim().min(10).max(5000),
})
export const schedule = z.strictObject({
  version, spare: z.enum(['available', 'busy', 'on hold', 'missing equipment']),
  transfer: cost, impact: cost,
  job: z.strictObject({ name: z.string().trim().min(2).max(100), start: local, end: local }).nullable(),
})
export const quote = z.strictObject({
  price: cost.positive(), dropoff: local, pickup: local, conditions: z.string().trim().max(800).default(''),
})
export const reply = z.strictObject({ raw })
export const reviewed = z.strictObject({ raw, version, quote })
export const preview = z.strictObject({ version: z.coerce.number().int().positive(), fingerprint: z.string() })
export const approval = z.strictObject({ version, index: shop, fingerprint: z.string(), checked: z.literal(true) })
export const resolution = z.strictObject({ sent: z.boolean() })
export const ticketPath = z.object({ key: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) })
export const shopPath = ticketPath.extend({ index: shopIndex })
export const deliveryPath = ticketPath.extend({ index: z.union([z.literal('booking'), shopIndex]) })

export type Schedule = z.infer<typeof schedule>
export type RequestEmail = z.infer<typeof requestEmail>
export type Approval = z.infer<typeof approval>
export type QuoteInput = z.infer<typeof quote>
export type Quote = QuoteInput & { raw: string; source: string }
type MailState = 'sending' | 'sent' | 'uncertain' | 'failed'
export type Shop = {
  requestId: number
  place?: Place & { origin: string }
  transport?: number
  name: string
  email: string
  state: 'draft' | MailState
  draft: string
  sent: string | null
  message_id: string | null
  quote: Quote | null
  previous?: Quote[]
}
export type Option = {
  index: number
  covered: boolean
  use_spare: boolean
  reason: string
  total: number
  extra: number
  hours: number
}
export type Plan = {
  options: Option[]
  best: number | null
  spare: Schedule['spare'] | 'reserved'
  fingerprint: string
}
type EventTime = { dateTime: string; timeZone: string }
export type RepairEvent = { id: string; summary: string; start: EventTime; end: EventTime }
export type Booking = {
  index: number
  event: RepairEvent
  plan: Plan
  use_spare: boolean
  prep: string | null
  job_end: string | null
  state: 'booking' | 'calendar_failed' | MailState
  event_id: string | null
  body: string
  message_id: string | null
}
// Persist the original field names so either backend can read these records.
export type Ticket = Schedule & {
  requestDraft?: string
  area?: string
  id: string
  vehicle: string
  driver: string
  report: string
  clarification?: Clarification
  opened: string
  hold: string
  summary: string
  source: string
  shops: Shop[]
  nextRequestId: number
  history: { time: string; actor: string; text: string }[]
  notified: string[]
  alerts: string[]
  booking: Booking | null
  review: boolean
}
