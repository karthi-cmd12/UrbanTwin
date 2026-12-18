export type Point2 = { x: number; y: number }
export type SpatialRoad = { id: string; lanes: number; coordinates: [number, number][] }
export type RouteRoad = { id: string; start_intersection_id: string; end_intersection_id: string }
export type SpatialIntersection = Point2 & { id: string }
export type SpatialBuilding = Point2 & { id: string; code: string; footprint_width_m: number; footprint_depth_m: number }
export type SpatialCityMap<TBuilding extends SpatialBuilding = SpatialBuilding> = { city: { center_x: number; center_y: number }; roads: SpatialRoad[]; intersections: SpatialIntersection[]; buildings: TBuilding[] }
export type FootprintCollision = { buildingId: string; otherId?: string; type: 'road_corridor' | 'road_marking' | 'intersection' | 'building' | 'vehicle_path'; message: string }
export type CitySpatialLayout<TBuilding extends SpatialBuilding = SpatialBuilding> = { buildings: TBuilding[]; corrections: { id: string; from: Point2; to: Point2 }[]; collisions: FootprintCollision[]; roadPolygons: Map<string, Point2[]>; bounds: { minX: number; maxX: number; minY: number; maxY: number } }

export const LANE_WIDTH_M = 3.5
export const SIDEWALK_WIDTH_M = 3
export const BUILDING_GAP_M = 7
export const INTERSECTION_CLEARANCE_M = 13
const EPSILON = 1e-6

export function vehicleTravelForward(currentRoad: RouteRoad, routeRoadIds: string[], destinationIntersectionId: string, roads: RouteRoad[]): boolean {
  const routeIndex = routeRoadIds.indexOf(currentRoad.id)
  const nextRoadId = routeIndex >= 0 ? routeRoadIds[routeIndex + 1] : undefined
  const nextRoad = roads.find((road) => road.id === nextRoadId)
  if (nextRoad) {
    if (nextRoad.start_intersection_id === currentRoad.end_intersection_id || nextRoad.end_intersection_id === currentRoad.end_intersection_id) return true
    if (nextRoad.start_intersection_id === currentRoad.start_intersection_id || nextRoad.end_intersection_id === currentRoad.start_intersection_id) return false
  }
  return destinationIntersectionId === currentRoad.end_intersection_id
}

export function segmentIntersectsRect(a: Point2, b: Point2, rect: { minX: number; maxX: number; minY: number; maxY: number }): boolean {
  let tMin = 0
  let tMax = 1
  const dx = b.x - a.x
  const dy = b.y - a.y
  for (const [origin, delta, min, max] of [[a.x, dx, rect.minX, rect.maxX], [a.y, dy, rect.minY, rect.maxY]] as const) {
    if (Math.abs(delta) < EPSILON) {
      if (origin < min || origin > max) return false
      continue
    }
    const near = (min - origin) / delta
    const far = (max - origin) / delta
    tMin = Math.max(tMin, Math.min(near, far))
    tMax = Math.min(tMax, Math.max(near, far))
    if (tMin > tMax) return false
  }
  return true
}

export function roadCorridorPolygon(road: SpatialRoad, width: number): Point2[] {
  const points = road.coordinates.map(([x, y]) => ({ x, y }))
  if (points.length < 2) return []
  const left: Point2[] = []
  const right: Point2[] = []
  for (let index = 0; index < points.length; index += 1) {
    const previous = points[Math.max(0, index - 1)]
    const next = points[Math.min(points.length - 1, index + 1)]
    const dx = next.x - previous.x
    const dy = next.y - previous.y
    const length = Math.hypot(dx, dy) || 1
    const offsetX = -dy / length * width / 2
    const offsetY = dx / length * width / 2
    left.push({ x: points[index].x + offsetX, y: points[index].y + offsetY })
    right.push({ x: points[index].x - offsetX, y: points[index].y - offsetY })
  }
  return [...left, ...right.reverse()]
}

function footprint(building: SpatialBuilding, extraX = 0, extraY = extraX) {
  return {
    minX: building.x - building.footprint_width_m / 2 - extraX,
    maxX: building.x + building.footprint_width_m / 2 + extraX,
    minY: building.y - building.footprint_depth_m / 2 - extraY,
    maxY: building.y + building.footprint_depth_m / 2 + extraY,
  }
}

function rectsOverlap(a: ReturnType<typeof footprint>, b: ReturnType<typeof footprint>): boolean {
  return a.minX < b.maxX - EPSILON && a.maxX > b.minX + EPSILON && a.minY < b.maxY - EPSILON && a.maxY > b.minY + EPSILON
}

function distanceToRect(point: Point2, rect: ReturnType<typeof footprint>): number {
  const dx = Math.max(rect.minX - point.x, 0, point.x - rect.maxX)
  const dy = Math.max(rect.minY - point.y, 0, point.y - rect.maxY)
  return Math.hypot(dx, dy)
}

function placementCollisions(candidate: SpatialBuilding, roads: SpatialRoad[], intersections: SpatialIntersection[], placed: SpatialBuilding[]): FootprintCollision[] {
  const result: FootprintCollision[] = []
  const box = footprint(candidate)
  for (const road of roads) {
    const buffer = road.lanes * LANE_WIDTH_M / 2 + SIDEWALK_WIDTH_M
    const expanded = footprint(candidate, buffer)
    for (let index = 1; index < road.coordinates.length; index += 1) {
      const [ax, ay] = road.coordinates[index - 1]
      const [bx, by] = road.coordinates[index]
      if (segmentIntersectsRect({ x: ax, y: ay }, { x: bx, y: by }, box)) {
        result.push({ buildingId: candidate.id, otherId: road.id, type: 'road_marking', message: `Building ${candidate.code} intersects centerline markings on road ${road.id}.` })
      }
      if (segmentIntersectsRect({ x: ax, y: ay }, { x: bx, y: by }, expanded)) {
        result.push({ buildingId: candidate.id, otherId: road.id, type: 'road_corridor', message: `Building ${candidate.code} overlaps road ${road.id} carriageway or sidewalk clearance.` })
        break
      }
    }
  }
  for (const node of intersections) {
    if (distanceToRect(node, box) < INTERSECTION_CLEARANCE_M) result.push({ buildingId: candidate.id, otherId: node.id, type: 'intersection', message: `Building ${candidate.code} encroaches on intersection ${node.id} clearance.` })
  }
  for (const other of placed) {
    if (rectsOverlap(footprint(candidate, BUILDING_GAP_M / 2), footprint(other, BUILDING_GAP_M / 2))) {
      result.push({ buildingId: candidate.id, otherId: other.id, type: 'building', message: `Building ${candidate.code} overlaps building ${other.code} or its ${BUILDING_GAP_M} m separation.` })
    }
  }
  return result
}

function candidatePositions(building: SpatialBuilding, bounds: CitySpatialLayout['bounds']): Point2[] {
  const marginX = building.footprint_width_m / 2 + 2
  const marginY = building.footprint_depth_m / 2 + 2
  const positions: Point2[] = [{ x: building.x, y: building.y }]
  const step = 8
  for (let y = Math.ceil((bounds.minY + marginY) / step) * step; y <= bounds.maxY - marginY; y += step) {
    for (let x = Math.ceil((bounds.minX + marginX) / step) * step; x <= bounds.maxX - marginX; x += step) positions.push({ x, y })
  }
  return positions.sort((a, b) => (a.x - building.x) ** 2 + (a.y - building.y) ** 2 - ((b.x - building.x) ** 2 + (b.y - building.y) ** 2) || a.y - b.y || a.x - b.x)
}

export function validateBuildingFootprints(buildings: SpatialBuilding[], roads: SpatialRoad[], intersections: SpatialIntersection[]): FootprintCollision[] {
  const collisions: FootprintCollision[] = []
  for (let index = 0; index < buildings.length; index += 1) collisions.push(...placementCollisions(buildings[index], roads, intersections, buildings.slice(0, index)))
  return collisions
}

export function validateVehiclePaths(buildings: SpatialBuilding[], roads: SpatialRoad[], vehicleRoadIds: string[][]): FootprintCollision[] {
  const collisions: FootprintCollision[] = []
  for (const route of vehicleRoadIds) for (const roadId of route) {
    const road = roads.find((item) => item.id === roadId)
    if (!road) continue
    for (const building of buildings) {
      const box = footprint(building)
      for (let index = 1; index < road.coordinates.length; index += 1) {
        const [ax, ay] = road.coordinates[index - 1]
        const [bx, by] = road.coordinates[index]
        if (segmentIntersectsRect({ x: ax, y: ay }, { x: bx, y: by }, box)) {
          collisions.push({ buildingId: building.id, otherId: roadId, type: 'vehicle_path', message: `Vehicle path on road ${roadId} intersects building ${building.code}.` })
          break
        }
      }
    }
  }
  return collisions
}

function pointSegmentDistance(point: Point2, a: Point2, b: Point2): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy))
}

export function createGreenSpaceSites(roads: SpatialRoad[], intersections: SpatialIntersection[], buildings: SpatialBuilding[]): Point2[] {
  const coordinates = roads.flatMap((road) => road.coordinates)
  if (!coordinates.length) return []
  const minX = Math.min(...coordinates.map(([x]) => x))
  const maxX = Math.max(...coordinates.map(([x]) => x))
  const minY = Math.min(...coordinates.map(([, y]) => y))
  const maxY = Math.max(...coordinates.map(([, y]) => y))
  const sites: Point2[] = []
  for (let y = minY + 40; y < maxY; y += 68) for (let x = minX + 40; x < maxX; x += 70) {
    const point = { x, y }
    const roadClear = roads.every((road) => road.coordinates.slice(1).every((end, index) => {
      const [ax, ay] = road.coordinates[index]
      return pointSegmentDistance(point, { x: ax, y: ay }, { x: end[0], y: end[1] }) > road.lanes * LANE_WIDTH_M / 2 + SIDEWALK_WIDTH_M + 10
    }))
    const buildingClear = buildings.every((building) => distanceToRect(point, footprint(building, 8)) > 0)
    const intersectionClear = intersections.every((node) => Math.hypot(x - node.x, y - node.y) > 26)
    if (roadClear && buildingClear && intersectionClear) sites.push(point)
  }
  return sites
}

export function createCitySpatialLayout<TBuilding extends SpatialBuilding>(city: SpatialCityMap<TBuilding>): CitySpatialLayout<TBuilding> {
  const nodes = city.intersections
  const bounds = {
    minX: Math.min(...nodes.map((node) => node.x)), maxX: Math.max(...nodes.map((node) => node.x)),
    minY: Math.min(...nodes.map((node) => node.y)), maxY: Math.max(...nodes.map((node) => node.y)),
  }
  const placed: TBuilding[] = []
  const corrections: CitySpatialLayout['corrections'] = []
  for (const building of [...city.buildings].sort((a, b) => a.code.localeCompare(b.code) || a.id.localeCompare(b.id))) {
    const invalid = placementCollisions(building, city.roads, nodes, placed)
    if (!invalid.length) {
      placed.push({ ...building })
      continue
    }
    let corrected: TBuilding | undefined
    for (const point of candidatePositions(building, bounds)) {
      const candidate = { ...building, ...point } as TBuilding
      if (!placementCollisions(candidate, city.roads, nodes, placed).length) {
        corrected = candidate
        break
      }
    }
    if (corrected) {
      placed.push(corrected)
      corrections.push({ id: building.id, from: { x: building.x, y: building.y }, to: { x: corrected.x, y: corrected.y } })
    } else {
      placed.push({ ...building })
    }
  }
  const collisions = validateBuildingFootprints(placed, city.roads, nodes)
  const roadPolygons = new Map(city.roads.map((road) => [road.id, roadCorridorPolygon(road, road.lanes * LANE_WIDTH_M)]))
  return { buildings: placed, corrections, collisions, roadPolygons, bounds }
}

export function mapToScenePoint(x: number, y: number, centerX: number, centerY: number, metersPerUnit = 70): [number, number, number] {
  return [(x - centerX) / metersPerUnit, 0.035, (y - centerY) / metersPerUnit]
}
