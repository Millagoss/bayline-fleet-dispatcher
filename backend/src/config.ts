import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { z } from 'zod'
import { email } from './domain/models.js'

export const root = resolve(import.meta.dirname, '../..')
export type Config = {
  mode: 'demo' | 'live'
  data: string
  base: string
  zone: string
  lead: number
  password: string
  inboxes: string[]
  apiKey: string
  model: string
  calendar: string
}

export function demoConfig(): Config {
  return {
    mode: 'demo', data: resolve(root, 'data/node-demo'), base: 'http://127.0.0.1:8001',
    zone: 'America/New_York', lead: 4, password: '', inboxes: [],
    apiKey: '', model: 'gemini-3.1-flash-lite', calendar: 'primary',
  }
}

// Demo never loads the live .env. Live activation needs both the CLI flag and the file setting.
export function liveConfig(): Config {
  const env = { ...parseEnv(readFileSync(resolve(root, '.env'), 'utf8')), ...process.env }
  if (env.DISPATCH_MODE !== 'live') throw new Error('Live mode is disabled in the project settings.')
  const config = demoConfig()
  const zone = env.FLEET_ZONE || config.zone
  new Intl.DateTimeFormat('en', { timeZone: zone })
  const inboxes = (env.TEST_INBOXES ?? '').toLowerCase().split(',').filter(s => s.trim())
  return {
    mode: 'live', data: resolve(root, 'data'), zone,
    base: z.literal('http://127.0.0.1:8000').parse((env.BASE_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '')),
    lead: z.coerce.number().int().positive().parse(env.DECISION_LEAD_HOURS ?? 4),
    password: z.string().min(12).max(512).parse(env.OWNER_PASSWORD),
    inboxes: z.array(email).min(1).parse(inboxes),
    apiKey: env.GEMINI_API_KEY || '',
    model: z.string().regex(/^[A-Za-z0-9_.-]+$/).parse(env.GEMINI_MODEL || config.model),
    calendar: env.CALENDAR_ID || 'primary',
  }
}
