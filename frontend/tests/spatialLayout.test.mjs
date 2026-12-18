import test from 'node:test'
import assert from 'node:assert/strict'
import { createCitySpatialLayout, createGreenSpaceSites, mapToScenePoint, validateBuildingFootprints, validateVehiclePaths, vehicleTravelForward } from '../src/features/city/spatialLayout.ts'

function seededCity() {
  const omitted = new Set(['0,0', '3,3'])
  const intersections = Array.from({ length: 4 }, (_, row) => Array.from({ length: 4 }, (_, col) => ({
    id: `N${row}${col}`, x: col * 300, y: row * 240,
  }))).flat().filter((item) => !omitted.has(`${Number(item.id[1])},${Number(item.id[2])}`))
  const roads = []
  for (let row = 0; row < 4; row += 1) for (let col = 0; col < 4; col += 1) {
    for (const [nextRow, nextCol] of [[row, col + 1], [row + 1, col]]) {
      if (nextRow > 3 || nextCol > 3 || omitted.has(`${row},${col}`) || omitted.has(`${nextRow},${nextCol}`)) continue
      const a = intersections.find((node) => node.id === `N${row}${col}`)
      const b = intersections.find((node) => node.id === `N${nextRow}${nextCol}`)
      roads.push({ id: `R${roads.length}`, lanes: (row === nextRow && row === 1) || (col === nextCol && col === 1) ? 4 : 2, coordinates: [[a.x, a.y], [b.x, b.y]] })
    }
  }
  const categories = ['residential', 'commercial', 'residential', 'educational', 'commercial', 'residential', 'hospital', 'residential', 'industrial', 'commercial', 'residential', 'educational', 'commercial', 'residential', 'industrial', 'residential', 'educational', 'commercial', 'residential', 'hospital', 'commercial', 'educational', 'industrial', 'residential']
  const buildings = categories.map((category, index) => ({ id: `B${index}`, code: `B${String(index).padStart(3, '0')}`, name: `Building ${index}`, category, floors: 4, x: 55 + index % 4 * 265, y: 38 + Math.floor(index / 4) * 110, footprint_width_m: category === 'industrial' || category === 'hospital' ? 52 : 38, footprint_depth_m: category === 'industrial' || category === 'hospital' ? 42 : 30 }))
  return { city: { center_x: 450, center_y: 360 }, roads, intersections, buildings }
}

test('seeded city placement removes building-road, intersection, and building collisions deterministically', () => {
  const city = seededCity()
  const layout = createCitySpatialLayout(city)
  const second = createCitySpatialLayout(city)
  assert.equal(layout.collisions.length, 0, layout.collisions.map((item) => item.message).join('\n'))
  assert.ok(layout.corrections.length > 0)
  assert.deepEqual(layout.buildings.map(({ id, x, y }) => ({ id, x, y })), second.buildings.map(({ id, x, y }) => ({ id, x, y })))
  assert.deepEqual(new Set(layout.buildings.map((item) => item.id)), new Set(city.buildings.map((item) => item.id)))
})

test('every generated live vehicle route uses road centerlines outside corrected footprints', () => {
  const city = seededCity()
  const layout = createCitySpatialLayout(city)
  const collisions = validateVehiclePaths(layout.buildings, city.roads, city.roads.map((road) => [road.id]))
  assert.deepEqual(collisions, [])
})

test('road corridor geometry uses the same persisted centerline coordinate space', () => {
  const city = seededCity()
  const layout = createCitySpatialLayout(city)
  const road = city.roads[0]
  const polygon = layout.roadPolygons.get(road.id)
  assert.equal(polygon.length, road.coordinates.length * 2)
  assert.ok(polygon.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)))
})

test('2D points and 3D points share the city center transform and landscaped sites avoid occupied space', () => {
  const city = seededCity()
  const layout = createCitySpatialLayout(city)
  const point = city.intersections[5]
  const projected = mapToScenePoint(point.x, point.y, city.city.center_x, city.city.center_y)
  assert.equal(projected[0] * 70 + city.city.center_x, point.x)
  assert.equal(projected[2] * 70 + city.city.center_y, point.y)
  const sites = createGreenSpaceSites(city.roads, city.intersections, layout.buildings)
  assert.ok(sites.length > 0)
  for (const site of sites) {
    for (const building of layout.buildings) assert.ok(Math.abs(site.x - building.x) >= building.footprint_width_m / 2 + 8 || Math.abs(site.y - building.y) >= building.footprint_depth_m / 2 + 8)
  }
})

test('collision diagnostics identify road, intersection, adjacent-building, and vehicle-path conflicts', () => {
  const city = seededCity()
  const obstructing = { ...city.buildings[0], id: 'obstructing', code: 'OBSTRUCTING', x: 300, y: 240 }
  const overlapping = { ...city.buildings[1], id: 'overlapping', code: 'OVERLAPPING', x: 300, y: 240 }
  const types = new Set(validateBuildingFootprints([obstructing, overlapping], city.roads, city.intersections).map((collision) => collision.type))
  assert.ok(types.has('road_corridor'))
  assert.ok(types.has('road_marking'))
  assert.ok(types.has('intersection'))
  assert.ok(types.has('building'))
  assert.ok(validateVehiclePaths([obstructing], city.roads, [[city.roads.find((road) => road.coordinates.some(([x, y]) => x === 300 && y === 240))?.id]]).length > 0)
})

test('vehicle orientation derives direction from the existing routed graph and destination', () => {
  const current = { id: 'R1', start_intersection_id: 'A', end_intersection_id: 'B' }
  const forwardNext = { id: 'R2', start_intersection_id: 'B', end_intersection_id: 'C' }
  const reverseNext = { id: 'R3', start_intersection_id: 'A', end_intersection_id: 'D' }
  assert.equal(vehicleTravelForward(current, ['R1', 'R2'], 'C', [current, forwardNext]), true)
  assert.equal(vehicleTravelForward(current, ['R1', 'R3'], 'D', [current, reverseNext]), false)
  assert.equal(vehicleTravelForward(current, ['R1'], 'B', [current]), true)
  assert.equal(vehicleTravelForward(current, ['R1'], 'A', [current]), false)
})
