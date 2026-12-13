import { Temporal } from '@js-temporal/polyfill'
import { RequestError } from './models.js'

export const hour = 3_600_000
export type Clock = () => number

// Preserve the UTC timestamp format used by existing reminder keys.
export function utc(ms: number): string {
  return new Date(ms).toISOString().replace('.000Z', '+00:00').replace('Z', '000+00:00')
}

export function instant(value: string): number {
  return Temporal.Instant.from(value).epochMilliseconds
}

export function localTime(value: string, zone: string): string {
  try {
    const local = Temporal.PlainDateTime.from(value, { overflow: 'reject' })
    return utc(local.toZonedDateTime(zone, { disambiguation: 'reject' }).epochMilliseconds)
  } catch {
    throw new RequestError(422, 'Choose a valid local time outside the daylight-saving transition.')
  }
}

export function weekday(now: number, zone: string, day: number, atHour: number, leadHours = 0): number {
  const local = Temporal.Instant.fromEpochMilliseconds(now).toZonedDateTimeISO(zone)
  let target = local.add({ days: (day - local.dayOfWeek + 7) % 7 })
    .withPlainTime({ hour: atHour })
  if (leadHours && target.epochMilliseconds - now <= leadHours * hour) target = target.add({ days: 7 })
  return target.epochMilliseconds
}

export function displayTime(value: string, zone: string): string {
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, month: 'short', day: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short',
  })
  const parts = Object.fromEntries(format.formatToParts(instant(value)).map(p => [p.type, p.value]))
  return [parts.month, parts.day + ',', parts.year, parts.hour + ':' + parts.minute, parts.timeZoneName].join(' ')
}
