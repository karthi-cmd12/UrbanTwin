import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { GeographicMapFeature, GeoJSONGeometry } from '../../lib/cityApi'

const EARTH_RADIUS_M = 6_371_008.8
export type GeographicOrigin = { longitude: number; latitude: number }
export type LocalPoint = { x: number; z: number }
export type BuildingHeight = { meters: number; kind: 'sourced' | 'estimated' | 'visual_fallback'; explanation: string }
export type GeometryLayer = 'building' | 'road' | 'green_space' | 'water' | 'facility'
export type BatchedChunk = { key: string; layer: GeometryLayer; geometry: THREE.BufferGeometry }

export function disposeBatchedChunks(chunks: BatchedChunk[]) {
  chunks.forEach(({ geometry }) => geometry.dispose())
}

/** Local azimuthal-equidistant projection: meters from a city-centered WGS84 origin. */
export function geographicToLocal([longitude, latitude]: [number, number], origin: GeographicOrigin): LocalPoint {
  const phi = latitude * Math.PI / 180
  const phi0 = origin.latitude * Math.PI / 180
  const deltaLambda = (longitude - origin.longitude) * Math.PI / 180
  const cosC = Math.min(1, Math.max(-1, Math.sin(phi0) * Math.sin(phi) + Math.cos(phi0) * Math.cos(phi) * Math.cos(deltaLambda)))
  const c = Math.acos(cosC)
  const k = c < 1e-12 ? 1 : c / Math.sin(c)
  const east = EARTH_RADIUS_M * k * Math.cos(phi) * Math.sin(deltaLambda)
  const north = EARTH_RADIUS_M * k * (Math.cos(phi0) * Math.sin(phi) - Math.sin(phi0) * Math.cos(phi) * Math.cos(deltaLambda))
  return { x: east, z: -north }
}

export function localToGeographic({ x, z }: LocalPoint, origin: GeographicOrigin): [number, number] {
  const east = x
  const north = -z
  const rho = Math.hypot(east, north)
  if (rho < 1e-8) return [origin.longitude, origin.latitude]
  const c = rho / EARTH_RADIUS_M
  const phi0 = origin.latitude * Math.PI / 180
  const phi = Math.asin(Math.cos(c) * Math.sin(phi0) + north * Math.sin(c) * Math.cos(phi0) / rho)
  const lambda = origin.longitude * Math.PI / 180 + Math.atan2(
    east * Math.sin(c), rho * Math.cos(phi0) * Math.cos(c) - north * Math.sin(phi0) * Math.sin(c),
  )
  return [lambda * 180 / Math.PI, phi * 180 / Math.PI]
}

export function resolveBuildingHeight(feature: GeographicMapFeature): BuildingHeight {
  const p = feature.properties
  if (p.source_height_m != null && p.source_height_m > 0) {
    return { meters: p.source_height_m, kind: 'sourced', explanation: `Source-provided height${p.source_height_raw ? ` (${p.source_height_raw})` : ''}` }
  }
  if (p.estimated_height_m != null && p.estimated_height_m > 0) {
    return { meters: p.estimated_height_m, kind: 'estimated', explanation: p.height_estimation_method ?? 'Estimated; method not recorded' }
  }
  const rawLevels = p.tags['building:levels'] ?? p.tags.levels
  const levels = Number(rawLevels)
  if (Number.isFinite(levels) && levels > 0 && levels < 200) {
    return { meters: levels * 3, kind: 'estimated', explanation: `${levels} sourced levels × 3 m/storey; estimated height` }
  }
  return { meters: 9, kind: 'visual_fallback', explanation: '9 m display fallback only; actual height unknown' }
}

export function lodForDistance(distanceM: number, citySpanM: number): 'city' | 'district' | 'street' {
  const ratio = distanceM / Math.max(citySpanM, 1)
  if (ratio > 0.34) return 'city'
  if (ratio > 0.10) return 'district'
  return 'street'
}

export function areaShapes(geometry: GeoJSONGeometry, origin: GeographicOrigin): THREE.Shape[] {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates]
    : geometry.type === 'MultiPolygon' ? geometry.coordinates : []
  const shapes: THREE.Shape[] = []
  for (const polygon of polygons) {
    const outer = polygon[0]
    if (!outer || outer.length < 4) continue
    const shape = new THREE.Shape()
    outer.slice(0, -1).forEach((position, index) => {
      const point = geographicToLocal(position, origin)
      if (index === 0) shape.moveTo(point.x, -point.z)
      else shape.lineTo(point.x, -point.z)
    })
    shape.closePath()
    for (const ring of polygon.slice(1)) {
      if (ring.length < 4) continue
      const hole = new THREE.Path()
      ring.slice(0, -1).forEach((position, index) => {
        const point = geographicToLocal(position, origin)
        if (index === 0) hole.moveTo(point.x, -point.z)
        else hole.lineTo(point.x, -point.z)
      })
      hole.closePath()
      shape.holes.push(hole)
    }
    shapes.push(shape)
  }
  return shapes
}

export function buildingGeometry(feature: GeographicMapFeature, origin: GeographicOrigin, heightVisualization = true): THREE.BufferGeometry | null {
  const height = heightVisualization ? resolveBuildingHeight(feature).meters : 6
  const parts = areaShapes(feature.geometry, origin).map((shape) => {
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 1 })
    geometry.rotateX(-Math.PI / 2)
    return geometry
  })
  return mergeAndDispose(parts)
}

export function areaGeometry(feature: GeographicMapFeature, origin: GeographicOrigin, height: number): THREE.BufferGeometry | null {
  const parts = areaShapes(feature.geometry, origin).map((shape) => {
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 1 })
    geometry.rotateX(-Math.PI / 2)
    return geometry
  })
  return mergeAndDispose(parts)
}

export function roadWidthMeters(feature: GeographicMapFeature): number {
  const highway = String(feature.properties.tags.highway ?? '').toLowerCase()
  const widths: Record<string, number> = {
    motorway: 16, motorway_link: 8, trunk: 13, trunk_link: 7, primary: 11, primary_link: 6,
    secondary: 8, secondary_link: 5.5, tertiary: 6.5, tertiary_link: 4.5,
    residential: 5.5, unclassified: 5, service: 3.5, living_street: 4, track: 3.5, footway: 1.8,
    path: 1.4, cycleway: 2,
  }
  const tagged = Number(feature.properties.tags.width)
  if (Number.isFinite(tagged) && tagged > 0 && tagged < 100) return tagged
  return widths[highway] ?? 4.5
}

export function roadRibbonShapes(feature: GeographicMapFeature, origin: GeographicOrigin): THREE.Shape[] {
  const lines = feature.geometry.type === 'LineString' ? [feature.geometry.coordinates]
    : feature.geometry.type === 'MultiLineString' ? feature.geometry.coordinates : []
  const halfWidth = roadWidthMeters(feature) / 2
  return lines.flatMap((line) => {
    if (line.length < 2) return []
    const points = line.map((position) => geographicToLocal(position, origin))
    const left: [number, number][] = []
    const right: [number, number][] = []
    points.forEach((point, index) => {
      const before = points[Math.max(0, index - 1)]
      const after = points[Math.min(points.length - 1, index + 1)]
      const dx = after.x - before.x
      const dz = after.z - before.z
      const length = Math.hypot(dx, dz) || 1
      const ox = -dz / length * halfWidth
      const oz = dx / length * halfWidth
      left.push([point.x + ox, point.z + oz])
      right.push([point.x - ox, point.z - oz])
    })
    const outline = [...left, ...right.reverse()]
    const shape = new THREE.Shape()
    outline.forEach(([x, z], index) => index === 0 ? shape.moveTo(x, -z) : shape.lineTo(x, -z))
    shape.closePath()
    return [shape]
  })
}

export function featureContainsLocalPoint(feature: GeographicMapFeature, point: LocalPoint, origin: GeographicOrigin): boolean {
  const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates]
    : feature.geometry.type === 'MultiPolygon' ? feature.geometry.coordinates : []
  for (const polygon of polygons) {
    const rings = polygon.map((ring) => ring.map((position) => geographicToLocal(position, origin)))
    if (rings.length && pointInRing(point, rings[0]) && !rings.slice(1).some((ring) => pointInRing(point, ring))) return true
  }
  return false
}

export function buildBatchedChunks(features: GeographicMapFeature[], origin: GeographicOrigin, chunkSizeM = 1000, heightVisualization = true): BatchedChunk[] {
  const buckets = new Map<string, { layer: GeometryLayer; parts: THREE.BufferGeometry[] }>()
  for (const feature of features) {
    const kind = feature.properties.feature_type
    let layer: GeometryLayer
    let geometry: THREE.BufferGeometry | null
    if (kind === 'building') { layer = 'building'; geometry = buildingGeometry(feature, origin, heightVisualization) }
    else if (kind === 'road') { layer = 'road'; geometry = shapesGeometry(roadRibbonShapes(feature, origin), 0.08) }
    else if (kind === 'green_space') { layer = 'green_space'; geometry = areaGeometry(feature, origin, 0.12) }
    else if (kind === 'waterway' || kind === 'water_body') { layer = 'water'; geometry = kind === 'water_body' ? areaGeometry(feature, origin, 0.16) : shapesGeometry(roadRibbonShapes({ ...feature, properties: { ...feature.properties, tags: { ...feature.properties.tags, width: feature.properties.tags.width ?? 12 } } }, origin), 0.12) }
    else if (kind === 'public_facility') { layer = 'facility'; geometry = feature.geometry.type === 'Point' || feature.geometry.type === 'MultiPoint' ? pointFacilityGeometry(feature, origin) : areaGeometry(feature, origin, 0.3) }
    else continue
    if (!geometry) continue
    geometry.computeBoundingBox()
    const center = geometry.boundingBox?.getCenter(new THREE.Vector3()) ?? new THREE.Vector3()
    const key = `${layer}:${Math.floor(center.x / chunkSizeM)}:${Math.floor(center.z / chunkSizeM)}`
    const bucket = buckets.get(key) ?? { layer, parts: [] }
    bucket.parts.push(geometry)
    buckets.set(key, bucket)
  }
  const chunks: BatchedChunk[] = []
  for (const [key, bucket] of buckets) {
    const geometry = mergeAndDispose(bucket.parts)
    if (geometry) chunks.push({ key, layer: bucket.layer, geometry })
  }
  return chunks
}

function pointFacilityGeometry(feature: GeographicMapFeature, origin: GeographicOrigin): THREE.BufferGeometry | null {
  const positions = feature.geometry.type === 'Point' ? [feature.geometry.coordinates]
    : feature.geometry.type === 'MultiPoint' ? feature.geometry.coordinates : []
  const markers = positions.map((position) => {
    const point = geographicToLocal(position, origin)
    const geometry = new THREE.CylinderGeometry(1.2, 1.8, 3, 6)
    geometry.translate(point.x, 1.5, point.z)
    return geometry
  })
  return mergeAndDispose(markers)
}

function shapesGeometry(shapes: THREE.Shape[], height: number): THREE.BufferGeometry | null {
  return mergeAndDispose(shapes.map((shape) => {
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 1 })
    geometry.rotateX(-Math.PI / 2)
    return geometry
  }))
}

function mergeAndDispose(parts: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (!parts.length) return null
  const merged = mergeGeometries(parts, false)
  parts.forEach((geometry) => geometry.dispose())
  if (merged) merged.computeVertexNormals()
  return merged
}

function pointInRing(point: LocalPoint, ring: LocalPoint[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j]
    if ((a.z > point.z) !== (b.z > point.z) && point.x < (b.x - a.x) * (point.z - a.z) / (b.z - a.z) + a.x) inside = !inside
  }
  return inside
}
