import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Config } from '../config.js'
import { RequestError, type Ticket } from '../domain/models.js'
import { weekday, type Clock } from '../domain/time.js'

function readTicket(body: string): Ticket {
  const ticket: Ticket = JSON.parse(body)
  // Old quote URLs were signed with the original position in the list.
  ticket.shops.forEach((shop, i) => { shop.requestId ??= i })
  ticket.nextRequestId ??= ticket.shops.length
  return ticket
}

export class Store {
  private readonly db: DatabaseSync
  private readonly secret: Uint8Array

  constructor(config: Config) {
    mkdirSync(config.data, { recursive: true })
    this.db = new DatabaseSync(resolve(config.data, config.mode + '.sqlite'))
    this.db.exec('PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS tickets (id TEXT PRIMARY KEY, body TEXT); CREATE TABLE IF NOT EXISTS keys (id INTEGER PRIMARY KEY, secret BLOB)')
    this.db.prepare('INSERT OR IGNORE INTO keys VALUES (1, ?)').run(randomBytes(32))
    this.secret = this.db.prepare('SELECT secret FROM keys WHERE id=1').get()!.secret as Uint8Array
  }

  close() { this.db.close() }

  transaction<T>(work: () => T extends PromiseLike<unknown> ? never : T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  get(key: string): Ticket {
    const row = this.db.prepare('SELECT body FROM tickets WHERE id=?').get(key)
    if (!row) throw new RequestError(404, 'Ticket not found.')
    return readTicket(row.body as string)
  }

  all(): Ticket[] {
    return this.db.prepare('SELECT body FROM tickets ORDER BY id DESC').all()
      .map(row => readTicket(row.body as string))
  }

  save(ticket: Ticket) {
    this.db.prepare('INSERT OR REPLACE INTO tickets VALUES (?, ?)').run(ticket.id, JSON.stringify(ticket))
  }

  signature(subject: string): string {
    return createHmac('sha256', this.secret).update(subject).digest('hex')
  }

  checkLink(subject: string, token: unknown) {
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)
        || !timingSafeEqual(Buffer.from(this.signature(subject)), Buffer.from(token))) {
      throw new RequestError(403, 'This private link is invalid.')
    }
  }

  demoClock(zone: string): Clock {
    const now = Date.now()
    this.db.exec('CREATE TABLE IF NOT EXISTS simulation (id INTEGER PRIMARY KEY, offset_seconds REAL)')
    this.db.prepare('INSERT OR IGNORE INTO simulation VALUES (1, ?)').run((weekday(now, zone, 3, 12) - now) / 1000)
    const offset = this.db.prepare('SELECT offset_seconds FROM simulation WHERE id=1').get()!.offset_seconds
    return () => Date.now() + Math.round(Number(offset) * 1000)
  }
}
