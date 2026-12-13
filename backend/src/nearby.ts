import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { RequestError } from './models.js'

const point = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])
type Point = z.infer<typeof point>
const feature = z.object({
  geometry: z.object({ coordinates: point }),
  properties: z.object({
    osm_type: z.enum(['N', 'W', 'R']), osm_id: z.int().positive(), osm_key: z.string(), osm_value: z.string(),
    name: z.string().optional(), street: z.string().optional(), housenumber: z.string().optional(),
    city: z.string().optional(), country: z.string().optional(),
  }),
})
const collection = z.object({ features: z.array(z.unknown()) })
export const area = z.string().trim().max(140).regex(/^[^\r\n]*$/)
export const search = z.strictObject({ area: area.min(2) })
export type Place = { id: string; name: string; address: string; distance: number; estimate: number }
export type Result = { origin: string; places: Place[]; searchId: string }

function place(id: string, name: string, address: string, km: number): Place {
  const tenths = Math.round(km * 10)
  return { id, name, address, distance: tenths / 10, estimate: tenths * 50 }
}

export const sampleShops = [
  place('metro', 'Metro Fleet Care', '22 Station Road', 3),
  place('city', 'City Garage', '40 West Avenue', 8),
  place('oak', 'Oak Street Auto', '85 Oak Street', 15),
]

function distance([x, y]: Point, [lon, lat]: Point) {
  const radians = Math.PI / 180
  const a = Math.sin((lat - y) * radians / 2) ** 2 +
    Math.cos(y * radians) * Math.cos(lat * radians) * Math.sin((lon - x) * radians / 2) ** 2
  return 12742 * Math.asin(Math.min(1, Math.sqrt(a)))
}

async function lookup(request: typeof fetch, path: string, params: Record<string, string>) {
  const response = await request('https://photon.komoot.io/' + path + '?' + new URLSearchParams(params), {
    headers: { 'User-Agent': 'BaylineFleetDispatcher/1.0 (local prototype)' },
    redirect: 'error', signal: AbortSignal.timeout(9000),
  })
  if (!response.ok) throw new Error('Map unavailable')
  return collection.parse(await response.json()).features.flatMap(value => {
    const parsed = feature.safeParse(value)
    return parsed.success ? [parsed.data] : []
  })
}

async function discover(request: typeof fetch, query: string) {
  let origin = query
  const pair = query.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/)
  let center: Point
  if (pair) {
    center = point.parse([Number(pair[2]), Number(pair[1])])
  } else {
    const [match] = await lookup(request, 'api/', { q: query, limit: '1' })
    if (!match) throw new RequestError(404, 'Place not found. Include a city and country or enter latitude, longitude.')
    center = match.geometry.coordinates
    const p = match.properties
    origin = [...new Set([p.name, p.city, p.country].filter(Boolean))].join(', ') || query
  }
  const [lon, lat] = center
  const items = await lookup(request, 'reverse', {
    lat: String(lat), lon: String(lon), radius: '16', osm_tag: 'shop:car_repair', limit: '30',
  })
  const places = new Map<string, Place>()
  for (const item of items) {
    const p = item.properties
    const name = p.name?.trim()
    if (p.osm_key !== 'shop' || p.osm_value !== 'car_repair' || !name || name.length < 2 || name.length > 80 || /[\r\n]/.test(name)) continue
    const km = distance(center, item.geometry.coordinates)
    if (km > 16) continue
    const address = [[p.housenumber, p.street].filter(Boolean).join(' '), p.city].filter(Boolean).join(', ')
    const id = ({ N: 'node', W: 'way', R: 'relation' })[p.osm_type] + '/' + p.osm_id
    places.set(id, place(id, name, address, km))
  }
  return { origin, places: [...places.values()].sort((a, b) => a.distance - b.distance).slice(0, 8) }
}

export class Nearby {
  private cache = new Map<string, Result & { expires: number }>()
  private next = 0
  constructor(private demo: boolean, private request = fetch) {}

  async find(query: string, now = Date.now()): Promise<Result> {
    const key = this.demo ? 'demo' : query.toLowerCase()
    for (const [k, entry] of this.cache) if (entry.expires <= now) this.cache.delete(k)
    const cached = this.cache.get(key)
    if (cached) return cached
    if (now < this.next) throw new RequestError(429, 'Please wait a moment before searching again.')
    this.next = now + 2000
    try {
      const data = this.demo ? { origin: 'Riverside depot', places: sampleShops } : await discover(this.request, query)
      const result = { ...data, searchId: randomUUID(), expires: now + 900000 }
      if (this.cache.size >= 30) this.cache.delete(this.cache.keys().next().value!)
      this.cache.set(key, result)
      return result
    } catch (error) {
      if (error instanceof RequestError || error instanceof z.ZodError) throw error
      throw new RequestError(503, 'Map search unavailable. Retry later or enter a shop and transport cost manually.')
    }
  }

  results(searchId: string): Result {
    const match = [...this.cache.values()].find(item => item.searchId === searchId && item.expires > Date.now())
    if (!match) throw new RequestError(409, 'Search again to refresh these shop results.')
    return match
  }

  pick(searchId: string, id: string) {
    const match = this.results(searchId)
    const selected = match.places.find(p => p.id === id)
    if (!selected) throw new RequestError(409, 'Search again to refresh these shop results.')
    return { ...selected, origin: match.origin }
  }
}
