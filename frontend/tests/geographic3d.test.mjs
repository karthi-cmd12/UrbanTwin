import test from 'node:test'
import assert from 'node:assert/strict'
import {
  areaShapes, buildBatchedChunks, buildingGeometry, disposeBatchedChunks,
  geographicToLocal, localToGeographic, lodForDistance, resolveBuildingHeight,
  roadRibbonShapes, roadWidthMeters,
} from '../src/features/city/geographic3dModel.ts'
import { GeographicViewportLoader } from '../src/features/city/geographicViewerModel.ts'
import { createGeographicWorkspaceState, geographicWorkspaceReducer } from '../src/features/city/geographicWorkspaceModel.ts'

const origin = { longitude: 80.25, latitude: 13.08 }
const rectangle = (west = 80.25, south = 13.08, delta = 0.001) => [[
  [west, south], [west + delta, south], [west + delta, south + delta], [west, south + delta], [west, south],
]]
const makeFeature = (id, kind, geometry, tags = {}, extras = {}) => ({
  type: 'Feature', id, geometry,
  properties: {
    import_job_id: 'job', source_version: 'v1', imported_at: null, snapshot_timestamp: null,
    source_url: null, license_name: 'fixture license', attribution: 'fixture attribution',
    feature_type: kind, osm_element_type: 'way', osm_element_id: 12, source_dataset: 'clearly-labelled-test-fixture',
    tags, attributes: {}, source_height_m: null, source_height_raw: null, estimated_height_m: null,
    height_estimation_method: null, height_uncertainty_m: null, ...extras,
  },
})

test('azimuthal-equidistant projection converts city coordinates to meter-scale local positions and back', () => {
  const point = geographicToLocal([80.251, 13.081], origin)
  assert.ok(point.x > 100 && point.x < 110)
  assert.ok(point.z < -100 && point.z > -112)
  const roundtrip = localToGeographic(point, origin)
  assert.ok(Math.abs(roundtrip[0] - 80.251) < 1e-9)
  assert.ok(Math.abs(roundtrip[1] - 13.081) < 1e-9)
})

test('building polygons extrude from source footprint and preserve polygon holes', () => {
  const coordinates = rectangle()
  coordinates.push([[80.2503, 13.0803], [80.2505, 13.0803], [80.2505, 13.0805], [80.2503, 13.0805], [80.2503, 13.0803]])
  const feature = makeFeature('building-hole', 'building', { type: 'Polygon', coordinates }, {}, { source_height_m: 24 })
  assert.equal(areaShapes(feature.geometry, origin)[0].holes.length, 1)
  const geometry = buildingGeometry(feature, origin)
  assert.ok(geometry)
  geometry.computeBoundingBox()
  assert.ok(Math.abs(geometry.boundingBox.max.y - geometry.boundingBox.min.y - 24) < 1e-6)
  assert.ok(geometry.boundingBox.min.z < -100 && geometry.boundingBox.max.z >= -1)
  geometry.dispose()
})

test('multipolygon footprints create independent building parts', () => {
  const first = rectangle()
  const second = rectangle(80.253, 13.08)
  const shapes = areaShapes({ type: 'MultiPolygon', coordinates: [first, second] }, origin)
  assert.equal(shapes.length, 2)
})

test('road ribbons follow source line coordinates and classification-derived widths', () => {
  const road = makeFeature('primary-road', 'road', {
    type: 'LineString', coordinates: [[80.25, 13.08], [80.251, 13.081], [80.252, 13.082]],
  }, { highway: 'primary' })
  const shapes = roadRibbonShapes(road, origin)
  assert.equal(roadWidthMeters(road), 11)
  assert.equal(shapes.length, 1)
  assert.ok(shapes[0].getPoints().length >= 6)
  const first = geographicToLocal(road.geometry.coordinates[0], origin)
  const edge = shapes[0].getPoints()[0]
  assert.ok(Math.abs(Math.hypot(edge.x - first.x, -edge.y - first.z) - 5.5) < 0.2)
})

test('height provenance distinguishes sourced, estimated and display-only fallback values', () => {
  const sourced = makeFeature('s', 'building', { type: 'Polygon', coordinates: rectangle() }, {}, { source_height_m: 17, source_height_raw: '17 m' })
  const estimated = makeFeature('e', 'building', { type: 'Polygon', coordinates: rectangle() }, {}, { estimated_height_m: 12, height_estimation_method: 'levels × 3 m' })
  const levels = makeFeature('l', 'building', { type: 'Polygon', coordinates: rectangle() }, { 'building:levels': '4' })
  const unknown = makeFeature('u', 'building', { type: 'Polygon', coordinates: rectangle() })
  assert.deepEqual(resolveBuildingHeight(sourced), { meters: 17, kind: 'sourced', explanation: 'Source-provided height (17 m)' })
  assert.equal(resolveBuildingHeight(estimated).kind, 'estimated')
  assert.equal(resolveBuildingHeight(levels).meters, 12)
  assert.equal(resolveBuildingHeight(unknown).kind, 'visual_fallback')
  assert.match(resolveBuildingHeight(unknown).explanation, /actual height unknown/)
})

test('LOD changes from city overview through district to street detail', () => {
  assert.equal(lodForDistance(5000, 10000), 'city')
  assert.equal(lodForDistance(2000, 10000), 'district')
  assert.equal(lodForDistance(500, 10000), 'street')
})

test('5k-feature synthetic fixture batches into spatial chunks and releases its GPU geometries', () => {
  const features = Array.from({ length: 5000 }, (_, index) => {
    const longitude = 80.25 + (index % 100) * 0.0005
    const latitude = 13.08 + Math.floor(index / 100) * 0.0005
    return makeFeature(`building-${index}`, 'building', { type: 'Polygon', coordinates: rectangle(longitude, latitude, 0.0002) }, {}, { source_height_m: 8 })
  })
  const chunks = buildBatchedChunks(features, origin, 1000)
  assert.ok(chunks.length > 1)
  assert.ok(chunks.length < features.length)
  let disposed = 0
  chunks.forEach(({ geometry }) => geometry.addEventListener('dispose', () => { disposed += 1 }))
  disposeBatchedChunks(chunks)
  assert.equal(disposed, chunks.length)
  assert.deepEqual(buildBatchedChunks([], origin), [])
})

test('viewport feature cache supports a smaller bounded capacity for the 3D renderer', async () => {
  const loader = new GeographicViewportLoader(2)
  let calls = 0
  const fetcher = async () => {
    calls += 1
    return { type: 'FeatureCollection', city_id: 'city', features: [], returned_count: 0, limit: 10, truncated: false, display_simplification_degrees: 0 }
  }
  const load = async (west) => {
    const result = loader.load('city', { bbox: [west, 13, west + 0.01, 13.01], types: ['building'], limit: 10, simplify: 0 }, fetcher)
    await result.promise
  }
  await load(80); await load(81); await load(82); await load(80)
  assert.equal(calls, 4)
})

test('2D/3D switching retains the selected city and switching cities returns to that city’s 2D overview', () => {
  let state = createGeographicWorkspaceState('city-a')
  state = geographicWorkspaceReducer(state, { type: 'set_view', mode: '3d' })
  assert.deepEqual(state, { cityId: 'city-a', mode: '3d' })
  state = geographicWorkspaceReducer(state, { type: 'set_view', mode: '2d' })
  assert.deepEqual(state, { cityId: 'city-a', mode: '2d' })
  state = geographicWorkspaceReducer(state, { type: 'set_view', mode: '3d' })
  state = geographicWorkspaceReducer(state, { type: 'select_city', cityId: 'city-b' })
  assert.deepEqual(state, { cityId: 'city-b', mode: '2d' })
})
