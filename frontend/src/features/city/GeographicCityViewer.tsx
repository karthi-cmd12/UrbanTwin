import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type WheelEvent } from 'react'
import {
  AlertCircle, Building2, ChevronDown, Compass, Layers3, LocateFixed, LoaderCircle,
  Maximize2, Minus, Plus, Search, X,
} from 'lucide-react'
import { cityApi, type GeographicBoundary, type GeographicFeatureType, type GeographicMapFeature, type GeographicStatus } from '../../lib/cityApi'
import {
  featureSearchText, fitFeature, fitGeographicBounds, geographicFeaturePath,
  makeProjectionFrame, pointPositions, projectPosition, viewportQuery, visibleFeature,
  GeographicViewportLoader, type ProjectedView,
} from './geographicViewerModel'

type GeographicCityViewerProps = { cityId: string; cityName: string; onSwitch3D?: () => void }
type MapLayers = Record<GeographicFeatureType, boolean>

const initialLayers: MapLayers = {
  road: true, building: true, green_space: true, waterway: true, water_body: true,
  boundary: true, public_facility: true, other: false,
}
const layerItems: { type: GeographicFeatureType; label: string; color: string }[] = [
  { type: 'road', label: 'Road network', color: '#d5b88e' },
  { type: 'building', label: 'Building footprints', color: '#9aa8ad' },
  { type: 'green_space', label: 'Parks & green space', color: '#668b72' },
  { type: 'waterway', label: 'Rivers & canals', color: '#5f9ab2' },
  { type: 'water_body', label: 'Lakes & water bodies', color: '#427e9d' },
  { type: 'public_facility', label: 'Public facilities', color: '#d8a76c' },
]

export function GeographicCityViewer({ cityId, cityName, onSwitch3D }: GeographicCityViewerProps) {
  const [boundary, setBoundary] = useState<GeographicBoundary | null>(null)
  const [status, setStatus] = useState<GeographicStatus | null>(null)
  const [boundaryLoading, setBoundaryLoading] = useState(true)
  const [boundaryError, setBoundaryError] = useState<string | null>(null)
  const [statusError, setStatusError] = useState<string | null>(null)
  const [viewportFeatures, setViewportFeatures] = useState<GeographicMapFeature[]>([])
  const [viewportTruncated, setViewportTruncated] = useState(false)
  const [viewportLoading, setViewportLoading] = useState(false)
  const [viewportError, setViewportError] = useState<string | null>(null)
  const [layers, setLayers] = useState(initialLayers)
  const [layersOpen, setLayersOpen] = useState(true)
  const [selected, setSelected] = useState<GeographicMapFeature | null>(null)
  const [search, setSearch] = useState('')
  const [view, setView] = useState<ProjectedView | null>(null)
  const [mapSize, setMapSize] = useState({ width: 1000, height: 640 })
  const [fullscreen, setFullscreen] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const mapShell = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const dragStart = useRef<{ x: number; y: number; view: ProjectedView } | null>(null)
  const loader = useRef(new GeographicViewportLoader())
  const frame = useMemo(() => boundary ? makeProjectionFrame(boundary.bbox) : null, [boundary])
  const aspect = mapSize.width / Math.max(mapSize.height, 1)

  useEffect(() => {
    const controller = new AbortController()
    setBoundary(null)
    setStatus(null)
    setView(null)
    setSelected(null)
    setViewportFeatures([])
    setViewportTruncated(false)
    setBoundaryLoading(true)
    setBoundaryError(null)
    setStatusError(null)
    loader.current.clear()
    Promise.allSettled([
      cityApi.geographicBoundary(cityId, controller.signal),
      cityApi.geospatialStatus(cityId, controller.signal),
    ]).then(([boundaryResult, statusResult]) => {
      if (controller.signal.aborted) return
      if (boundaryResult.status === 'fulfilled') setBoundary(boundaryResult.value)
      else if (!isAbort(boundaryResult.reason)) setBoundaryError(errorMessage(boundaryResult.reason, 'No geographic boundary is registered for this city.'))
      if (statusResult.status === 'fulfilled') setStatus(statusResult.value)
      else if (!isAbort(statusResult.reason)) setStatusError(errorMessage(statusResult.reason, 'Import status is unavailable.'))
    }).finally(() => {
      if (!controller.signal.aborted) setBoundaryLoading(false)
    })
    return () => controller.abort()
  }, [cityId, attempt])

  useEffect(() => {
    const target = mapShell.current
    if (!target) return
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect && rect.width > 0 && rect.height > 0) {
        setMapSize({ width: rect.width, height: rect.height })
      }
    })
    observer.observe(target)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!boundary || !frame) return
    setView(fitGeographicBounds(boundary.bbox, frame, aspect))
  }, [boundary, frame, aspect])

  const visibleTypes = useMemo(
    () => layerItems.filter(({ type }) => layers[type]).map(({ type }) => type),
    [layers],
  )
  useEffect(() => {
    if (!view || !frame || !boundary) return
    if (!visibleTypes.length) {
      loader.current.cancel()
      setViewportFeatures([])
      setViewportTruncated(false)
      setViewportLoading(false)
      return
    }
    let active = true
    const query = viewportQuery(view, frame, visibleTypes)
    const timer = window.setTimeout(() => {
      setViewportLoading(true)
      setViewportError(null)
      const pending = loader.current.load(cityId, query, (id, request, signal) =>
        cityApi.geographicFeatures(id, request, signal),
      )
      pending.promise.then((result) => {
        if (!active || !result) return
        setViewportFeatures(result.features)
        setViewportTruncated(result.truncated)
      }).catch((reason: unknown) => {
        if (active && !isAbort(reason)) setViewportError(errorMessage(reason, 'Geographic features could not be loaded.'))
      }).finally(() => {
        if (active) setViewportLoading(false)
      })
    }, 260)
    return () => {
      active = false
      window.clearTimeout(timer)
      loader.current.cancel()
    }
  }, [cityId, view, frame, boundary, visibleTypes])

  useEffect(() => {
    const update = () => setFullscreen(document.fullscreenElement === mapShell.current)
    document.addEventListener('fullscreenchange', update)
    return () => document.removeEventListener('fullscreenchange', update)
  }, [])

  const fitCity = useCallback(() => {
    if (boundary && frame) setView(fitGeographicBounds(boundary.bbox, frame, aspect))
    setSelected(null)
  }, [boundary, frame, aspect])

  const zoom = useCallback((factor: number, anchor?: [number, number]) => {
    setView((current) => {
      if (!current) return current
      const centerX = anchor?.[0] ?? current.x + current.width / 2
      const centerY = anchor?.[1] ?? current.y + current.height / 2
      const width = Math.max(current.width * factor, 0.00002)
      const height = Math.max(current.height * factor, 0.00002)
      const ratioX = (centerX - current.x) / current.width
      const ratioY = (centerY - current.y) / current.height
      return { x: centerX - width * ratioX, y: centerY - height * ratioY, width, height }
    })
  }, [])

  const onWheel = (event: WheelEvent<SVGSVGElement>) => {
    event.preventDefault()
    if (!view) return
    const rect = event.currentTarget.getBoundingClientRect()
    const anchor: [number, number] = [
      view.x + ((event.clientX - rect.left) / rect.width) * view.width,
      view.y + ((event.clientY - rect.top) / rect.height) * view.height,
    ]
    zoom(event.deltaY < 0 ? 0.82 : 1.22, anchor)
  }

  const onPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (!view || event.button !== 0 || (event.target as Element).closest('[data-map-feature]')) return
    event.currentTarget.setPointerCapture(event.pointerId)
    dragStart.current = { x: event.clientX, y: event.clientY, view }
  }
  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const start = dragStart.current
    const rect = event.currentTarget.getBoundingClientRect()
    if (!start || rect.width === 0 || rect.height === 0) return
    setView({
      ...start.view,
      x: start.view.x - ((event.clientX - start.x) / rect.width) * start.view.width,
      y: start.view.y - ((event.clientY - start.y) / rect.height) * start.view.height,
    })
  }
  const onPointerUp = () => { dragStart.current = null }

  const toggleLayer = (type: GeographicFeatureType) => {
    setLayers((current) => ({ ...current, [type]: !current[type] }))
    if (selected?.properties.feature_type === type) setSelected(null)
  }

  const searchResults = useMemo(() => {
    const value = search.trim().toLocaleLowerCase()
    if (!value) return []
    return viewportFeatures.filter((feature) => featureSearchText(feature).includes(value)).slice(0, 6)
  }, [search, viewportFeatures])

  const chooseFeature = (feature: GeographicMapFeature) => {
    setSelected(feature)
    setSearch('')
    if (frame) {
      const next = fitFeature(feature, frame, aspect)
      if (next) setView(next)
    }
  }

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement === mapShell.current) await document.exitFullscreen()
      else await mapShell.current?.requestFullscreen()
    } catch { setFullscreen(false) }
  }

  const dataStatus = status?.data_status ?? (boundary ? 'available' : 'unavailable')
  const statusLabel: Record<typeof dataStatus, string> = {
    unavailable: 'Geographic data unavailable',
    boundary_only: 'Boundary available · no features imported',
    partial: 'Geographic import partial',
    available: 'Geographic features available · coverage unverified',
  }

  return <section className="overflow-hidden border border-line bg-panel">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
      <div className="flex min-w-0 items-center gap-3">
        <span className="grid h-8 w-8 shrink-0 place-items-center border border-teal/25 bg-teal/[.06] text-teal"><Compass size={15} /></span>
        <div className="min-w-0">
          <h2 className="truncate text-sm font-medium text-white">{cityName} · City Explorer</h2>
          <p className="mt-1 text-[10px] text-slate-500">WGS84 geographic features · view and completeness based on imported source data</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`border px-2 py-1 text-[9px] ${dataStatus === 'available' ? 'border-teal/30 text-teal' : dataStatus === 'partial' ? 'border-amber/30 text-amber' : 'border-line text-slate-400'}`} role="status">
          {boundaryLoading ? 'Checking geographic data…' : statusLabel[dataStatus]}
        </span>
        {status && <span className="text-[9px] text-slate-500">{status.feature_count.toLocaleString()} geographic features</span>}
        {onSwitch3D && <button onClick={onSwitch3D} className="border border-line px-2.5 py-1.5 text-[10px] text-slate-300 hover:border-teal/40">3D view</button>}
      </div>
    </header>

    <div className="grid xl:grid-cols-[minmax(0,1fr)_292px]">
      <div className="relative min-w-0">
        <div className="absolute inset-x-3 top-3 z-20 flex items-start justify-between gap-2 sm:inset-x-4">
          <div className="relative w-full max-w-[320px]">
            <div className="flex items-center border border-line bg-[#111821]/95 px-3 shadow-md backdrop-blur">
              <Search size={14} className="shrink-0 text-slate-500" />
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search loaded features" aria-label="Search loaded geographic features" className="h-10 min-w-0 flex-1 bg-transparent px-2 text-xs text-slate-200 outline-none placeholder:text-slate-600" />
              {search && <button onClick={() => setSearch('')} aria-label="Clear search" className="text-slate-500 hover:text-white"><X size={14} /></button>}
            </div>
            {search && <div className="absolute left-0 right-0 top-full max-h-64 overflow-auto border border-line bg-[#111821] shadow-xl">
              {searchResults.length ? searchResults.map((feature) => <button key={feature.id} onClick={() => chooseFeature(feature)} className="flex w-full items-center justify-between gap-3 border-b border-line/70 px-3 py-2.5 text-left hover:bg-white/[.04]"><span className="truncate text-[11px] text-slate-200">{String(feature.properties.tags.name ?? feature.properties.attributes.name ?? feature.properties.feature_type)}</span><span className="shrink-0 text-[9px] text-slate-500">{feature.properties.feature_type.replace('_', ' ')}</span></button>) : <div className="px-3 py-3 text-[10px] text-slate-500">No matching feature in the currently loaded view.</div>}
              <div className="px-3 py-2 text-[9px] text-slate-600">Search covers features loaded for the current viewport.</div>
            </div>}
          </div>
          <div className="flex shrink-0 items-center border border-line bg-[#111821]/95 shadow-md">
            <button onClick={() => zoom(0.78)} aria-label="Zoom in" className="grid h-10 w-10 place-items-center text-slate-300 hover:bg-white/[.05] hover:text-white"><Plus size={15} /></button>
            <button onClick={() => zoom(1.28)} aria-label="Zoom out" className="grid h-10 w-10 place-items-center border-l border-line text-slate-300 hover:bg-white/[.05] hover:text-white"><Minus size={15} /></button>
            <button onClick={fitCity} aria-label="Fit city to map" className="grid h-10 w-10 place-items-center border-l border-line text-slate-300 hover:bg-white/[.05] hover:text-white"><LocateFixed size={14} /></button>
            <button onClick={() => void toggleFullscreen()} aria-label={fullscreen ? 'Exit full screen' : 'Full screen map'} className="grid h-10 w-10 place-items-center border-l border-line text-slate-300 hover:bg-white/[.05] hover:text-white"><Maximize2 size={14} /></button>
          </div>
        </div>

        <div ref={mapShell} className="relative h-[min(70vh,780px)] min-h-[500px] bg-[#0c141b] xl:min-h-[650px]">
          <svg ref={svgRef} viewBox={view ? `${view.x} ${view.y} ${view.width} ${view.height}` : '0 0 1 1'} preserveAspectRatio="xMidYMid meet" role="application" aria-label={`${cityName} geographic map`} className={`absolute inset-0 h-full w-full touch-none ${dragStart.current ? 'cursor-grabbing' : 'cursor-grab'}`} onWheel={onWheel} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
            <rect x={view?.x ?? 0} y={view?.y ?? 0} width={view?.width ?? 1} height={view?.height ?? 1} fill="#0c141b" />
            {boundary && frame && layers.boundary && <path d={geographicFeaturePath(boundary.geometry, frame)} fill="#142822" fillRule="evenodd" stroke="#6fa58c" strokeWidth={Math.max((view?.width ?? 1) * 0.0012, 0.000015)} data-testid="city-boundary" />}
            {viewportFeatures.filter((feature) => visibleFeature(feature, layers) && feature.properties.feature_type !== 'boundary').map((feature) => <GeographicFeatureMark key={feature.id} feature={feature} frame={frame} view={view} selected={selected?.id === feature.id} onSelect={chooseFeature} />)}
          </svg>

          {!boundaryLoading && !boundary && <div className="absolute inset-0 z-10 grid place-items-center bg-[#0c141b]/90 px-6 text-center">
            <div className="max-w-md"><AlertCircle size={23} className="mx-auto text-amber" /><h3 className="mt-3 text-sm font-medium text-white">Geographic boundary unavailable</h3><p className="mt-2 text-xs leading-5 text-slate-400">{boundaryError ?? 'No validated boundary is registered for this city. No demonstration geometry is shown.'}</p>{statusError && <p className="mt-2 text-[10px] text-slate-600">Import status: {statusError}</p>}<button onClick={() => setAttempt((value) => value + 1)} className="mt-4 border border-line px-3 py-2 text-xs text-slate-200 hover:border-teal/40">Retry</button></div>
          </div>}

          {boundaryLoading && <div className="absolute inset-0 grid place-items-center"><div className="flex items-center gap-2 border border-line bg-[#101820]/90 px-3 py-2 text-[10px] text-slate-300"><LoaderCircle size={13} className="animate-spin text-teal" />Loading boundary and import status</div></div>}
          {viewportLoading && boundary && <div role="status" className="absolute bottom-3 right-3 z-10 flex items-center gap-2 border border-line bg-[#101820]/90 px-2.5 py-2 text-[9px] text-slate-300"><LoaderCircle size={12} className="animate-spin text-teal" />Loading viewport features</div>}
          {viewportError && <div role="alert" className="absolute bottom-3 left-3 z-10 flex max-w-sm items-start gap-2 border border-amber/30 bg-[#171614]/95 px-3 py-2 text-[10px] text-amber"><AlertCircle size={13} className="mt-0.5 shrink-0" />{viewportError}</div>}
          {viewportTruncated && <div className="absolute left-1/2 top-16 z-10 max-w-[min(420px,80%)] -translate-x-1/2 border border-line bg-[#101820]/95 px-3 py-2 text-[9px] leading-4 text-slate-300">Viewport result reached its feature limit. Zoom in to load finer detail; this is a display limit, not an import-completeness claim.</div>}

          <div className="absolute bottom-3 right-3 z-10 flex items-center gap-2 border border-line bg-[#101820]/90 px-2.5 py-2 text-[9px] text-slate-400">
            {viewportLoading ? 'Updating view' : `${viewportFeatures.length.toLocaleString()} features in viewport`}
            {view && <span className="border-l border-line pl-2">{(1 / Math.max(view.width, 0.0001)).toFixed(0)}×</span>}
          </div>

          <div className="absolute bottom-3 left-3 z-10 flex flex-col gap-2">
            <div className="w-48 border border-line bg-[#101820]/95 shadow-lg">
              <button onClick={() => setLayersOpen((open) => !open)} aria-expanded={layersOpen} className="flex w-full items-center justify-between px-3 py-2.5 text-[9px] font-semibold uppercase tracking-[.12em] text-slate-400"><span className="flex items-center gap-2"><Layers3 size={13} />Map layers</span><ChevronDown size={13} className={layersOpen ? '' : '-rotate-90'} /></button>
              {layersOpen && <div className="space-y-0.5 border-t border-line px-2 py-2">
                {layerItems.map((layer) => <label key={layer.type} className="flex cursor-pointer items-center gap-2 px-1 py-1.5 text-[10px] text-slate-300"><input type="checkbox" checked={layers[layer.type]} onChange={() => toggleLayer(layer.type)} className="accent-teal" /><span className="h-2 w-2" style={{ backgroundColor: layer.color }} />{layer.label}</label>)}
                <label className="flex cursor-pointer items-center gap-2 px-1 py-1.5 text-[10px] text-slate-300"><input type="checkbox" checked={layers.boundary} onChange={() => toggleLayer('boundary')} className="accent-teal" /><span className="h-2 w-2 border border-[#6fa58c]" />City boundary</label>
              </div>}
            </div>
            <div className="flex items-center gap-3 border border-line bg-[#101820]/95 px-3 py-2 text-[9px] text-slate-400"><span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-[#d5b88e]" />Road</span><span className="flex items-center gap-1.5"><span className="h-2 w-2 bg-[#9aa8ad]" />Building</span><span className="flex items-center gap-1.5"><span className="h-2 w-2 bg-[#427e9d]" />Water</span></div>
          </div>
        </div>
      </div>

      <aside className="border-t border-line bg-[#111821] xl:border-l xl:border-t-0">
        <div className="border-b border-line px-4 py-3"><div className="text-[9px] font-semibold uppercase tracking-[.14em] text-slate-500">Feature information</div><h3 className="mt-1 text-xs font-medium text-white">{selected ? featureName(selected) : cityName}</h3></div>
        {selected ? <FeatureDetails feature={selected} onClose={() => setSelected(null)} /> : <div className="space-y-4 p-4">
          <div className="grid grid-cols-2 gap-2"><Stat label="Boundary" value={status?.boundary_available ? 'Loaded' : boundary ? 'Loaded' : 'Unavailable'} /><Stat label="Map features" value={(status?.feature_count ?? 0).toLocaleString()} /><Stat label="Latest import" value={status?.latest_import_status ?? 'Unknown'} /><Stat label="Coverage" value="Unverified" /></div>
          {status && Object.keys(status.category_counts).length > 0 && <div className="border-t border-line pt-3"><div className="text-[9px] font-semibold uppercase tracking-[.12em] text-slate-500">Imported by type</div><dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1">{Object.entries(status.category_counts).sort(([a], [b]) => a.localeCompare(b)).map(([type, count]) => <div key={type} className="flex justify-between gap-2 text-[9px]"><dt className="truncate text-slate-500">{type.replace(/_/g, ' ')}</dt><dd className="text-slate-300">{count.toLocaleString()}</dd></div>)}</dl><p className="mt-2 text-[9px] text-slate-600">Counts describe stored records; geographic completeness is not verified.</p></div>}
          {statusError && <div role="alert" className="border border-amber/20 bg-amber/[.04] p-3 text-[10px] leading-4 text-amber">Import status could not be loaded: {statusError}</div>}
          {boundary && <div className="border-t border-line pt-3"><div className="text-[9px] font-semibold uppercase tracking-[.12em] text-slate-500">Boundary source</div><p className="mt-2 text-[10px] leading-4 text-slate-300">{String(boundary.properties.attributes.source_name ?? boundary.properties.source_dataset)}</p><p className="mt-1 break-all text-[9px] text-slate-500">{String(boundary.properties.attributes.source_url ?? '')}</p><p className="mt-2 text-[9px] leading-4 text-slate-500">{boundary.properties.attribution} · {boundary.properties.license_name}</p><p className="mt-2 text-[9px] text-slate-600">Import validation: {boundary.properties.validation_status} · Geometry data is not proof of complete city coverage.</p></div>}
          {viewportFeatures.length === 0 && boundary && !viewportLoading && !viewportError && <p className="border-t border-line pt-3 text-[10px] leading-4 text-slate-500">No geographic features were returned for the current viewport and visible layers.</p>}
          <p className="border-t border-line pt-3 text-[9px] leading-4 text-slate-600">Drag to pan · scroll to zoom · click a feature to inspect its tags and provenance.</p>
        </div>}
      </aside>
    </div>
  </section>
}

const GeographicFeatureMark = memo(function GeographicFeatureMark({
  feature, frame, view, selected, onSelect,
}: {
  feature: GeographicMapFeature
  frame: ReturnType<typeof makeProjectionFrame> | null
  view: ProjectedView | null
  selected: boolean
  onSelect: (feature: GeographicMapFeature) => void
}) {
  if (!frame || !view) return null
  const kind = feature.properties.feature_type
  const tags = feature.properties.tags
  const road = kind === 'road'
  const primaryRoad = ['motorway', 'trunk', 'primary', 'secondary'].includes(String(tags.highway))
  const stroke = selected ? '#e9f2ed' : kind === 'road' ? (primaryRoad ? '#d3bb98' : '#82786b') : kind === 'waterway' ? '#5f9ab2' : kind === 'water_body' ? '#427e9d' : kind === 'green_space' ? '#668b72' : kind === 'building' ? '#8d9aa0' : '#d8a76c'
  const fill = kind === 'building' ? '#687981' : kind === 'green_space' ? '#294936' : kind === 'water_body' ? '#1a4053' : 'none'
  const width = road ? (primaryRoad ? view.width * 0.001 : view.width * 0.00043) : kind === 'waterway' ? view.width * 0.00075 : view.width * 0.00018
  const path = geographicFeaturePath(feature.geometry, frame)
  const onClick = (event: MouseEvent) => { event.stopPropagation(); onSelect(feature) }
  if (feature.geometry.type === 'Point' || feature.geometry.type === 'MultiPoint') {
    const radius = Math.max(view.width * 0.001, 0.000018)
    return <g data-map-feature="true" onClick={onClick} role="button" tabIndex={0} aria-label={`Select ${featureName(feature)}`} className="cursor-pointer">
      {pointPositions(feature.geometry).map((position, index) => { const [cx, cy] = projectPosition(position, frame); return <circle key={`${feature.id}-${index}`} cx={cx} cy={cy} r={radius} fill={selected ? '#f5f6ee' : stroke} stroke="#111a20" strokeWidth={radius * 0.35} /> })}
    </g>
  }
  return <path data-map-feature="true" d={path} fill={fill} fillRule="evenodd" stroke={stroke} strokeWidth={width} strokeLinejoin="round" opacity={kind === 'building' ? 0.82 : 0.96} className="cursor-pointer" onClick={onClick} role="button" tabIndex={0} aria-label={`Select ${featureName(feature)}`} />
})

function FeatureDetails({ feature, onClose }: { feature: GeographicMapFeature; onClose: () => void }) {
  const properties = feature.properties
  const tags = Object.entries(properties.tags).slice(0, 18)
  const name = featureName(feature)
  return <div className="space-y-4 p-4">
    <div className="flex items-start justify-between gap-3"><div><span className="text-[9px] uppercase tracking-[.1em] text-teal">{properties.feature_type.replace(/_/g, ' ')}</span><h4 className="mt-1 text-sm font-medium text-white">{name}</h4></div><button onClick={onClose} aria-label="Close feature details" className="text-slate-500 hover:text-white"><X size={14} /></button></div>
    <div className="space-y-2 border-y border-line py-3 text-[10px]">
      <Detail label="OSM element" value={properties.osm_element_id ? `${properties.osm_element_type} ${properties.osm_element_id}` : 'Source feature'} />
      <Detail label="Dataset" value={properties.source_dataset} />
      <Detail label="Import job" value={properties.import_job_id} />
      <Detail label="Source version" value={properties.source_version ?? 'Not recorded'} />
      <Detail label="Imported" value={properties.imported_at ? new Date(properties.imported_at).toLocaleString() : 'Not recorded'} />
      {properties.snapshot_timestamp && <Detail label="Source snapshot" value={new Date(properties.snapshot_timestamp).toLocaleString()} />}
      <Detail label="License" value={properties.license_name} />
      <p className="leading-4 text-slate-500">{properties.attribution}</p>
      {properties.osm_element_id && properties.osm_element_type && <a className="inline-block text-teal hover:text-white" href={`https://www.openstreetmap.org/${properties.osm_element_type}/${properties.osm_element_id}`} target="_blank" rel="noreferrer">Open source feature ↗</a>}
    </div>
    {properties.source_height_m != null && <div className="border border-line p-3"><div className="text-[9px] uppercase tracking-[.1em] text-slate-500">Sourced height</div><div className="mt-1 text-xs text-slate-100">{properties.source_height_m} m{properties.source_height_raw ? ` · ${properties.source_height_raw}` : ''}</div></div>}
    {properties.estimated_height_m != null && <div className="border border-amber/20 bg-amber/[.035] p-3"><div className="flex items-center gap-2 text-[9px] uppercase tracking-[.1em] text-amber"><Building2 size={12} />Estimated height</div><div className="mt-1 text-xs text-slate-100">{properties.estimated_height_m} m</div><p className="mt-1 text-[9px] leading-4 text-slate-500">{properties.height_estimation_method ?? 'Method not recorded'} · not a verified measurement</p></div>}
    <div><div className="text-[9px] font-semibold uppercase tracking-[.12em] text-slate-500">Source tags</div>{tags.length ? <dl className="mt-2 max-h-72 space-y-1 overflow-auto">{tags.map(([key, value]) => <div key={key} className="grid grid-cols-[90px_1fr] gap-2 border-b border-line/70 py-1 text-[9px]"><dt className="truncate text-slate-500">{key}</dt><dd className="break-words text-slate-300">{String(value)}</dd></div>)}</dl> : <p className="mt-2 text-[10px] text-slate-500">No original tags were recorded.</p>}</div>
    {properties.source_url && <a href={properties.source_url} target="_blank" rel="noreferrer" className="block break-all text-[9px] text-teal hover:text-white">{properties.source_url}</a>}
  </div>
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div className="border border-line bg-[#0d141b] p-2.5"><div className="text-[8px] uppercase tracking-[.1em] text-slate-600">{label}</div><div className="mt-1 truncate text-[10px] text-slate-200">{value}</div></div>
}

function Detail({ label, value }: { label: string; value: string }) {
  return <div className="flex items-start justify-between gap-3"><span className="shrink-0 text-slate-500">{label}</span><span className="break-all text-right text-slate-300">{value}</span></div>
}

function featureName(feature: GeographicMapFeature) {
  return String(feature.properties.tags.name ?? feature.properties.attributes.name ?? feature.properties.feature_type.replace(/_/g, ' '))
}

function errorMessage(reason: unknown, fallback: string) {
  return reason instanceof Error ? reason.message : fallback
}

function isAbort(reason: unknown) {
  return reason instanceof DOMException && reason.name === 'AbortError'
}
