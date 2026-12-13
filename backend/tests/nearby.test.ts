import { expect, it, vi } from 'vitest'
import { Nearby } from '../src/integrations/nearby.js'

function feature(id: number, latitude: number, value = 'car_repair') {
  return {
    properties: { name: 'Garage ' + id, osm_type: 'N', osm_id: id, osm_key: 'shop', osm_value: value },
    geometry: { coordinates: [0, latitude] },
  }
}

it('looks up a place and filters, deduplicates and sorts its shops by distance', async () => {
  const network = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ features: [feature(1, 0, 'city')] }))
    .mockResolvedValueOnce(Response.json({ features: [
      feature(3, 0.1), feature(2, 0.01), feature(2, 0.01), feature(4, 1), feature(5, 0, 'cafe'), {},
    ] }))
  const directory = new Nearby(false, network)
  const result = await directory.find('Central station')
  expect(result.places.map(p => [p.id, p.distance, p.estimate])).toEqual([['node/2', 1.1, 550], ['node/3', 11.1, 5550]])
  expect(await directory.find('Central station')).toEqual(result)
  expect(network).toHaveBeenCalledTimes(2)
  expect(String(network.mock.calls[1][0])).toContain('shop%3Acar_repair')
  expect(directory.pick(result.searchId, 'node/2').name).toBe('Garage 2')
  expect(() => directory.pick('missing', 'node/2')).toThrow('Search again')
})

it('skips geocoding for coordinates and distinguishes empty results from provider failure', async () => {
  const network = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ features: [] }))
    .mockResolvedValueOnce(new Response('', { status: 429 }))
  const directory = new Nearby(false, network)
  expect((await directory.find('40.75, -73.98', 100)).places).toEqual([])
  expect(String(network.mock.calls[0][0])).toContain('reverse?lat=40.75&lon=-73.98')
  await expect(directory.find('another', 101)).rejects.toMatchObject({ status: 429 })
  await expect(directory.find('another', 2200)).rejects.toMatchObject({ status: 503 })
  await expect(directory.find('95, 0', 5000)).rejects.toThrow()
  expect(network).toHaveBeenCalledTimes(2)
})
