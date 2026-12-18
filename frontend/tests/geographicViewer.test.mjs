import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildGeographicFeaturesPath,
  featureBounds,
  featureSearchText,
  fitFeature,
  fitGeographicBounds,
  geographicFeaturePath,
  GeographicViewportLoader,
  makeProjectionFrame,
  projectPosition,
  projectedViewToBounds,
  viewportQuery,
  visibleFeature,
} from '../src/features/city/geographicViewerModel.ts'

const bounds = [80.1, 12.85, 80.34, 13.24]
const geometry = {
  type: 'Polygon',
  coordinates: [[[80.2, 13.1], [80.21, 13.1], [80.21, 13.11], [80.2, 13.1]]],
}
const feature = {
  type: 'Feature', id: 'feature-1', geometry,
  properties: {
    feature_type: 'building', osm_element_type: 'way', osm_element_id: 101,
    source_dataset: 'osm-fixture', tags: { name: 'Library' }, attributes: {},
    source_height_m: null, source_height_raw: null, estimated_height_m: 9,
    height_estimation_method: 'levels × 3 m', height_uncertainty_m: 3,
  },
}
const response = (cityId, features = [feature]) => ({
  type: 'FeatureCollection', city_id: cityId, features,
  returned_count: features.length, limit: 5000, truncated: false,
  display_simplification_degrees: 0.00001,
})
const query = (bbox = bounds, types = ['road', 'building']) => ({
  bbox, types, limit: 2000, simplify: 0.00005,
})

test('boundary bounds establish an actual projected city overview', () => {
  const frame = makeProjectionFrame(bounds)
  const view = fitGeographicBounds(bounds, frame, 1.5)
  const [west, south, east, north] = projectedViewToBounds(view, frame)
  assert.ok(west <= bounds[0] && south <= bounds[1])
  assert.ok(east >= bounds[2] && north >= bounds[3])
  assert.ok(Math.cos(frame.originLatitude * Math.PI / 180) < 1)
})

test('viewport URL carries city, bbox, repeated layer types and detail parameters', () => {
  const path = buildGeographicFeaturesPath('city/id', query())
  const url = new URL(path, 'http://localhost')
  assert.equal(url.pathname, '/cities/city%2Fid/geospatial/features')
  assert.equal(url.searchParams.get('bbox'), bounds.map((value) => value.toFixed(6)).join(','))
  assert.deepEqual(url.searchParams.getAll('type'), ['road', 'building'])
  assert.equal(url.searchParams.get('limit'), '2000')
  assert.equal(url.searchParams.get('simplify'), '0.00005')
})

test('overview requests general layers first and zoomed requests add buildings with finer detail', () => {
  const frame = makeProjectionFrame(bounds)
  const overview = viewportQuery(fitGeographicBounds(bounds, frame), frame, ['road', 'building', 'public_facility'])
  assert.deepEqual(overview.types, ['road'])
  assert.ok(overview.limit < 5000)
  const detail = viewportQuery({ x: 0, y: 0, width: 0.01, height: 0.01 }, frame, ['road', 'building'])
  assert.deepEqual(detail.types, ['road', 'building'])
  assert.ok(detail.limit > overview.limit)
  assert.ok(detail.simplify < overview.simplify)
})

test('feature bounds, selection focus, and geographic geometry paths use source coordinates', () => {
  const frame = makeProjectionFrame(bounds)
  assert.deepEqual(featureBounds(feature), [80.2, 13.1, 80.21, 13.11])
  assert.ok(fitFeature(feature, frame, 1.5))
  const [x, y] = projectPosition([80.2, 13.1], frame)
  assert.ok(Number.isFinite(x) && Number.isFinite(y))
  assert.match(geographicFeaturePath(geometry, frame), /^M/)
  assert.match(featureSearchText(feature), /library/)
})

test('layer visibility excludes features without altering their source geometry', () => {
  assert.equal(visibleFeature(feature, { building: false }), false)
  assert.equal(visibleFeature(feature, { building: true }), true)
  assert.equal(feature.geometry, geometry)
})

test('empty geographic datasets return an explicit empty collection without fabricated features', async () => {
  const loader = new GeographicViewportLoader()
  const pending = loader.load('city-empty', query(), async (cityId) => response(cityId, []))
  assert.deepEqual((await pending.promise)?.features, [])
})

test('viewport API errors propagate to the map error state', async () => {
  const loader = new GeographicViewportLoader()
  const pending = loader.load('city-error', query(), async () => { throw new Error('Spatial API unavailable') })
  await assert.rejects(pending.promise, /Spatial API unavailable/)
})

test('new city requests cancel old requests and cannot reuse another city result', async () => {
  const loader = new GeographicViewportLoader()
  let oldSignal
  const previous = loader.load('city-a', query(), (_cityId, _query, signal) => {
    oldSignal = signal
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))))
  })
  const next = loader.load('city-b', query(), async (cityId) => response(cityId))
  assert.equal(oldSignal.aborted, true)
  assert.equal(await previous.promise, null)
  assert.equal((await next.promise)?.city_id, 'city-b')
})

test('cancel aborts the current viewport request', async () => {
  const loader = new GeographicViewportLoader()
  let signal
  const pending = loader.load('city-cancel', query(), (_cityId, _query, requestSignal) => {
    signal = requestSignal
    return new Promise((_resolve, reject) => requestSignal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))))
  })
  loader.cancel()
  assert.equal(signal.aborted, true)
  assert.equal(await pending.promise, null)
})

test('large viewport cache is bounded and evicts least recently used entries', async () => {
  const loader = new GeographicViewportLoader()
  let fetches = 0
  const fetcher = async (cityId) => { fetches += 1; return response(cityId) }
  for (let index = 0; index < 13; index += 1) {
    const item = query([80 + index / 100, 12, 81 + index / 100, 13])
    await loader.load('city-large', item, fetcher).promise
  }
  await loader.load('city-large', query([80, 12, 81, 13]), fetcher).promise
  assert.equal(fetches, 14)
})

test('cached viewport is reused for the same city, extent, layers and detail level', async () => {
  const loader = new GeographicViewportLoader()
  let fetches = 0
  const fetcher = async (cityId) => { fetches += 1; return response(cityId) }
  await loader.load('city-cache', query(), fetcher).promise
  const cached = loader.load('city-cache', query(), fetcher)
  assert.equal(cached.cached, true)
  assert.equal((await cached.promise)?.city_id, 'city-cache')
  assert.equal(fetches, 1)
})
