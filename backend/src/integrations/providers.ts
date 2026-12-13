import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { z } from 'zod'
import type { Config } from '../config.js'
import { messageParts } from './email.js'
import { Gemini } from './gemini.js'
import { email, type RepairEvent } from '../domain/models.js'
import { instant } from '../domain/time.js'

export class Uncertain extends Error {}
export class Conflict extends Error {}
export class SlotBusy extends Conflict {}
export type Windows = Map<number, [string, string]>

const credentials = z.object({
  client_id: z.string().min(1), client_secret: z.string().min(1), refresh_token: z.string().min(1),
  token: z.string().optional().nullable(), expiry: z.string().optional(),
})
const page = z.object({
  items: z.array(z.object({ status: z.string().optional(), transparency: z.string().optional() })),
  nextPageToken: z.string().optional(),
})
const receipt = z.object({ id: z.string().min(1) })

async function checked(response: Response) {
  if (!response.ok) throw new Error('Google request failed.')
  return response.json()
}

export class Providers {
  readonly ai: Gemini
  private readonly events: string
  private cached?: { token: string; expires: number }
  private refreshing?: Promise<string>

  constructor(readonly config: Config, private request = fetch) {
    this.ai = new Gemini(config, request)
    this.events = 'https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(config.calendar) + '/events'
  }

  // Use the existing authorized-user file, keeping refreshed tokens in memory only.
  private async loadToken(): Promise<string> {
    const raw = await readFile(resolve(this.config.data, 'token.json'), 'utf8')
    const { token, expiry, client_id, client_secret, refresh_token } = credentials.parse(JSON.parse(raw))
    if (token && expiry && Date.parse(expiry) > Date.now() + 60_000) {
      this.cached = { token, expires: Date.parse(expiry) }
      return token
    }
    const response = await this.request('https://oauth2.googleapis.com/token', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      body: new URLSearchParams({ client_id, client_secret, refresh_token, grant_type: 'refresh_token' }),
    })
    const result = z.object({ access_token: z.string().min(1), expires_in: z.number().positive() })
      .parse(await checked(response))
    this.cached = { token: result.access_token, expires: Date.now() + result.expires_in * 1000 }
    return this.cached.token
  }

  private async headers() {
    if (!this.cached || this.cached.expires <= Date.now() + 60_000) {
      this.refreshing ??= this.loadToken().finally(() => { this.refreshing = undefined })
      await this.refreshing
    }
    return { Authorization: 'Bearer ' + this.cached!.token, 'Content-Type': 'application/json' }
  }

  async send(recipient: string, subject: string, body: string, key: string, html?: string): Promise<string> {
    if (this.config.mode === 'demo') return 'demo-' + key
    if (email.parse(recipient) !== recipient || !this.config.inboxes.includes(recipient.toLowerCase())) {
      throw new Error('Recipient not approved.')
    }
    const headers = await this.headers()
    const mail = [
      'To: ' + recipient, 'Subject: =?UTF-8?B?' + Buffer.from(subject).toString('base64') + '?=',
      'MIME-Version: 1.0', ...messageParts(body, html),
    ].join('\r\n')
    const raw = Buffer.from(mail).toString('base64url')
    let response: Response
    try {
      response = await this.request('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000), headers, body: JSON.stringify({ raw }),
      })
    } catch { throw new Uncertain() }
    if (response.status >= 500 || response.status === 408) throw new Uncertain()
    if (!response.ok) throw new Error('Mail rejected.')
    try {
      return receipt.parse(await response.json()).id
    } catch { throw new Uncertain() }
  }

  private async calendar(url: string, event?: RepairEvent) {
    return this.request(url, {
      method: event ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(event ? 15000 : 10000),
      headers: await this.headers(), body: event ? JSON.stringify(event) : undefined,
    })
  }

  private async busyCount(timeMin: string, timeMax: string) {
    const params = new URLSearchParams({
      timeMin, timeMax, singleEvents: 'true', fields: 'nextPageToken,items(status,transparency)',
    })
    let count = 0
    const seen = new Set<string>()
    while (true) {
      const response = await this.calendar(this.events + '?' + params)
      const data = page.parse(await checked(response))
      for (const item of data.items) {
        if (item.transparency !== 'transparent' && item.status !== 'cancelled') count++
      }
      if (!data.nextPageToken) return count
      if (seen.has(data.nextPageToken)) throw new Error('Calendar pagination failed.')
      seen.add(data.nextPageToken)
      params.set('pageToken', data.nextPageToken)
    }
  }

  async busyCounts(windows: Windows): Promise<Map<number, number>> {
    const counts = new Map<number, number>()
    for (const [index, [start, end]] of windows) {
      counts.set(index, this.config.mode === 'demo' ? 0 : await this.busyCount(start, end))
    }
    return counts
  }

  private async existing(event: RepairEvent): Promise<string | null> {
    const response = await this.calendar(this.events + '/' + encodeURIComponent(event.id))
    if (response.status === 404) return null
    if (response.status === 410) throw new Conflict()
    const found = await checked(response)
    if (found.status === 'cancelled' || found.summary !== event.summary || found.id !== event.id ||
        !found.start?.dateTime || !found.end?.dateTime ||
        instant(found.start.dateTime) !== instant(event.start.dateTime) ||
        instant(found.end.dateTime) !== instant(event.end.dateTime)) throw new Conflict()
    return event.id
  }

  async book(event: RepairEvent): Promise<string> {
    if (this.config.mode === 'demo') return 'demo-' + event.id
    const previous = await this.existing(event)
    if (previous) return previous
    if (await this.busyCount(event.start.dateTime, event.end.dateTime)) throw new SlotBusy()
    const response = await this.calendar(this.events, event)
    if (response.status === 409) {
      const matched = await this.existing(event)
      if (matched) return matched
    }
    const result = receipt.parse(await checked(response))
    if (result.id !== event.id) throw new Conflict()
    return result.id
  }
}
