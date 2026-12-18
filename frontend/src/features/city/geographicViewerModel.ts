import type {
  GeographicMapFeature,
  GeographicViewport,
  GeographicFeatureType,
  GeoJSONGeometry,
} from '../../lib/cityApi'

export type GeoBounds = [west: number, south: number, east: number, north: number]
export type ProjectedView = { x: number; y: number; width: number; height: number }
export type ProjectionFrame = { originLongitude: number; originLatitude: number; longitudeScale: number }
export type ViewportQuery = {
  bbox: GeoBounds
  types: GeographicFeatureType[]
  limit: number
  simplify: number
}

export function makeProjectionFrame(bounds: GeoBounds): ProjectionFrame {
  const latitude = (bounds[1] + bounds[3]) / 2
  return {
    originLongitude: (bounds[0] + bounds[2]) / 2,
    originLatitude: latitude,
    longitudeScale: Math.max(0.1, Math.cos(latitude * Math.PI / 180)),
  }
}

export function projectPosition([longitude, latitude]: [number, number], frame: ProjectionFrame): [number, number] {
  return [
    (longitude - frame.originLongitude) * frame.longitudeScale,
    frame.originLatitude - latitude,
  ]
}

export function fitGeographicBounds(bounds: GeoBounds, frame: ProjectionFrame, aspect = 1.55, padding = 0.055): ProjectedView {
  const [west, south, east, north] = bounds
  const [left, bottom] = projectPosition([west, south], frame)
  const [right, top] = projectPosition([east, north], frame)
  let width = Math.max(right - left, 1e-5) * (1 + padding * 2)
  let height = Math.max(bottom - top, 1e-5) * (1 + padding * 2)
  if (width / height < aspect) width = height * aspect
  else height = width / aspect
  const centerX = (left + right) / 2
  const centerY = (top + bottom) / 2
  return { x: centerX - width / 2, y: centerY - height / 2, width, height }
}

export function projectedViewToBounds(view: ProjectedView, frame: ProjectionFrame): GeoBounds {
  const west = frame.originLongitude + view.x / frame.longitudeScale
  const east = frame.originLongitude + (view.x + view.width) / frame.longitudeScale
  const north = frame.originLatitude - view.y
  const south = frame.originLatitude - (view.y + view.height)
  return [west, south, east, north]
}

export function featurePositions(geometry: GeoJSONGeometry): [number, number][] {
  const result: [number, number][] = []
  const visit = (value: unknown) => {
    if (!Array.isArray(value)) return
    if (value.length === 2 && value.every((coordinate) => typeof coordinate === 'number')) {
      result.push([value[0] as number, value[1] as number])
      return
    }
    value.forEach(visit)
  }
  visit(geometry.coordinates)
  return result
}

export function featureBounds(feature: GeographicMapFeature): GeoBounds | null {
  const points = featurePositions(feature.geometry)
  if (!points.length) return null
  const longitudes = points.map(([longitude]) => longitude)
  const latitudes = points.map(([, latitude]) => latitude)
  return [Math.min(...longitudes), Math.min(...latitudes), Math.max(...longitudes), Math.max(...latitudes)]
}

export function fitFeature(feature: GeographicMapFeature, frame: ProjectionFrame, aspect: number): ProjectedView | null {
  const bounds = featureBounds(feature)
  if (!bounds) return null
  const [west, south, east, north] = bounds
  const padded: GeoBounds = [
    west - Math.max(east - west, 0.0002) * 1.8,
    south - Math.max(north - south, 0.0002) * 1.8,
    east + Math.max(east - west, 0.0002) * 1.8,
    north + Math.max(north - south, 0.0002) * 1.8,
  ]
  return fitGeographicBounds(padded, frame, aspect, 0.02)
}

export function geographicFeaturePath(geometry: GeoJSONGeometry, frame: ProjectionFrame): string {
  const point = (position: [number, number]) => {
    const [x, y] = projectPosition(position, frame)
    return `${x.toFixed(6)},${y.toFixed(6)}`
  }
  const line = (positions: [number, number][]) => positions.map((position, index) => `${index ? 'L' : 'M'}${point(position)}`).join(' ')
  const ring = (positions: [number, number][]) => `${line(positions)} Z`
  const polygons = (items: [number, number][][][]) => items.flatMap((polygon) => polygon.map(ring)).join(' ')
  switch (geometry.type) {
    case 'LineString': return line(geometry.coordinates)
    case 'MultiLineString': return geometry.coordinates.map(line).join(' ')
    case 'Polygon': return polygons([geometry.coordinates])
    case 'MultiPolygon': return polygons(geometry.coordinates)
    default: return ''
  }
}

export function pointPositions(geometry: GeoJSONGeometry): [number, number][] {
  if (geometry.type === 'Point') return [geometry.coordinates]
  if (geometry.type === 'MultiPoint') return geometry.coordinates
  return []
}

export function viewportQuery(view: ProjectedView, frame: ProjectionFrame, visibleTypes: GeographicFeatureType[]): ViewportQuery {
  const bbox = projectedViewToBounds(view, frame)
  const span = Math.max(bbox[2] - bbox[0], bbox[3] - bbox[1])
  const detailed = span < 0.16
  const types = visibleTypes.filter((type) => type !== 'boundary' && (detailed || (type !== 'building' && type !== 'public_facility' && type !== 'other')))
  if (span > 0.24) return { bbox, types, limit: 1200, simplify: 0.00012 }
  if (span > 0.09) return { bbox, types, limit: 2600, simplify: 0.000045 }
  return { bbox, types, limit: 5000, simplify: 0.000006 }
}

export function buildGeographicFeaturesPath(cityId: string, query: ViewportQuery): string {
  const params = new URLSearchParams()
  params.set('bbox', query.bbox.map((value) => value.toFixed(6)).join(','))
  query.types.forEach((type) => params.append('type', type))
  params.set('limit', String(query.limit))
  params.set('simplify', String(query.simplify))
  return `/cities/${encodeURIComponent(cityId)}/geospatial/features?${params.toString()}`
}

export type GeographicViewportFetcher = (
  cityId: string,
  query: ViewportQuery,
  signal: AbortSignal,
) => Promise<GeographicViewport>

type ViewportLoad = { cached: boolean; promise: Promise<GeographicViewport | null>; cancel: () => void }

export class GeographicViewportLoader {
  private readonly cache = new Map<string, GeographicViewport>()
  private active: AbortController | null = null
  private readonly maxEntries: number

  constructor(maxEntries = 12) {
    this.maxEntries = maxEntries
  }

  load(cityId: string, query: ViewportQuery, fetcher: GeographicViewportFetcher): ViewportLoad {
    this.cancel()
    const key = JSON.stringify([cityId, query.bbox.map((value) => Number(value.toFixed(5))), [...query.types].sort(), query.limit, query.simplify])
    const cached = this.cache.get(key)
    if (cached) {
      this.cache.delete(key)
      this.cache.set(key, cached)
      return { cached: true, promise: Promise.resolve(cached), cancel: () => undefined }
    }
    const controller = new AbortController()
    this.active = controller
    const promise = fetcher(cityId, query, controller.signal).then((result) => {
      if (controller.signal.aborted || this.active !== controller) return null
      this.cache.set(key, result)
      while (this.cache.size > this.maxEntries) this.cache.delete(this.cache.keys().next().value as string)
      return result
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return null
      throw error
    }).finally(() => {
      if (this.active === controller) this.active = null
    })
    return { cached: false, promise, cancel: () => controller.abort() }
  }

  cancel() {
    this.active?.abort()
    this.active = null
  }

  clear() {
    this.cancel()
    this.cache.clear()
  }
}

export function featureSearchText(feature: GeographicMapFeature): string {
  const tags = feature.properties.tags
  const attributes = feature.properties.attributes
  return String(tags.name ?? attributes.name ?? feature.properties.feature_type).toLocaleLowerCase()
}

export function visibleFeature(feature: GeographicMapFeature, layers: Record<GeographicFeatureType, boolean>): boolean {
  return layers[feature.properties.feature_type]
}
