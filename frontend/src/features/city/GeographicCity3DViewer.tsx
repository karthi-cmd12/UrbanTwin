import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import * as THREE from 'three'
import {
  AlertCircle, Building2, LoaderCircle, LocateFixed, RotateCcw, Search, X,
} from 'lucide-react'
import { cityApi, type GeographicBoundary, type GeographicFeatureType, type GeographicMapFeature, type GeographicStatus } from '../../lib/cityApi'
import { featurePositions, featureSearchText, GeographicViewportLoader, type GeoBounds } from './geographicViewerModel'
import {
  buildBatchedChunks, disposeBatchedChunks, featureContainsLocalPoint, geographicToLocal, localToGeographic,
  lodForDistance, resolveBuildingHeight, type BatchedChunk, type GeographicOrigin, type LocalPoint,
} from './geographic3dModel'

type Props = { cityId: string; cityName: string; onSwitch2D: () => void }
type CameraView = { target: LocalPoint; distance: number }
type LayerFlags = Record<'building' | 'road' | 'green_space' | 'water' | 'facility' | 'boundary', boolean>
const defaultLayers: LayerFlags = { building: true, road: true, green_space: true, water: true, facility: true, boundary: true }
const colors: Record<BatchedChunk['layer'], string> = {
  building: '#87949a', road: '#b7a78b', green_space: '#476c53', water: '#397d9c', facility: '#d3a365',
}

export function GeographicCity3DViewer({ cityId, cityName, onSwitch2D }: Props) {
  const [boundary, setBoundary] = useState<GeographicBoundary | null>(null)
  const [status, setStatus] = useState<GeographicStatus | null>(null)
  const [features, setFeatures] = useState<GeographicMapFeature[]>([])
  const [featuresTruncated, setFeaturesTruncated] = useState(false)
  const [selected, setSelected] = useState<GeographicMapFeature | null>(null)
  const [layers, setLayers] = useState(defaultLayers)
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(true)
  const [featureBusy, setFeatureBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [featureError, setFeatureError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [cameraView, setCameraView] = useState<CameraView | null>(null)
  const [focusTarget, setFocusTarget] = useState<LocalPoint | null>(null)
  const [focusRevision, setFocusRevision] = useState(0)
  const [resetIndex, setResetIndex] = useState(0)
  const [showHeights, setShowHeights] = useState(true)
  const loader = useRef(new GeographicViewportLoader(4))
  const origin = useMemo<GeographicOrigin | null>(() => boundary ? {
    longitude: (boundary.bbox[0] + boundary.bbox[2]) / 2,
    latitude: (boundary.bbox[1] + boundary.bbox[3]) / 2,
  } : null, [boundary])
  const projectedBounds = useMemo(() => boundary && origin ? featurePositions(boundary.geometry).reduce((bounds, position) => {
    const point = geographicToLocal(position, origin)
    bounds.minX = Math.min(bounds.minX, point.x); bounds.maxX = Math.max(bounds.maxX, point.x)
    bounds.minZ = Math.min(bounds.minZ, point.z); bounds.maxZ = Math.max(bounds.maxZ, point.z)
    return bounds
  }, { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity }) : null, [boundary, origin])
  const citySpan = projectedBounds ? Math.max(projectedBounds.maxX - projectedBounds.minX, projectedBounds.maxZ - projectedBounds.minZ) : 1
  const lod = cameraView ? lodForDistance(cameraView.distance, citySpan) : 'city'

  useEffect(() => {
    const controller = new AbortController()
    loader.current.clear()
    setBoundary(null); setStatus(null); setFeatures([]); setFeaturesTruncated(false); setSelected(null); setCameraView(null)
    setBusy(true); setError(null); setFeatureError(null)
    Promise.allSettled([cityApi.geographicBoundary(cityId, controller.signal), cityApi.geospatialStatus(cityId, controller.signal)])
      .then(([boundaryResult, statusResult]) => {
        if (controller.signal.aborted) return
        if (boundaryResult.status === 'fulfilled') setBoundary(boundaryResult.value)
        else setError(message(boundaryResult.reason, 'Geographic boundary could not be loaded.'))
        if (statusResult.status === 'fulfilled') setStatus(statusResult.value)
        else setError((current) => current ?? message(statusResult.reason, 'Import status could not be loaded.'))
      })
      .finally(() => { if (!controller.signal.aborted) setBusy(false) })
    return () => { controller.abort(); loader.current.clear() }
  }, [cityId, attempt])

  useEffect(() => {
    if (!boundary || !origin || !projectedBounds) return
    setCameraView({
      target: { x: (projectedBounds.minX + projectedBounds.maxX) / 2, z: (projectedBounds.minZ + projectedBounds.maxZ) / 2 },
      distance: Math.max(citySpan * 1.35, 100),
    })
    setFocusTarget({ x: (projectedBounds.minX + projectedBounds.maxX) / 2, z: (projectedBounds.minZ + projectedBounds.maxZ) / 2 })
  }, [boundary, origin, projectedBounds, citySpan])

  useEffect(() => {
    if (!cameraView || !origin || !projectedBounds) return
    const level = lodForDistance(cameraView.distance, citySpan)
    const extentScale = level === 'city' ? 0.78 : level === 'district' ? 0.38 : 0.19
    const half = Math.max(cameraView.distance * Math.tan(38 * Math.PI / 360), 180)
    const aspect = typeof window === 'undefined' ? 1.45 : Math.max(0.75, window.innerWidth / Math.max(window.innerHeight, 1))
    const halfX = Math.min(half * aspect, citySpan * extentScale)
    const halfZ = Math.min(half, citySpan * extentScale)
    const corners = [
      { x: cameraView.target.x - halfX, z: cameraView.target.z - halfZ },
      { x: cameraView.target.x + halfX, z: cameraView.target.z - halfZ },
      { x: cameraView.target.x + halfX, z: cameraView.target.z + halfZ },
      { x: cameraView.target.x - halfX, z: cameraView.target.z + halfZ },
    ].map((point) => localToGeographic(point, origin))
    const bbox: GeoBounds = [
      Math.max(-180, Math.min(...corners.map(([longitude]) => longitude))),
      Math.max(-90, Math.min(...corners.map(([, latitude]) => latitude))),
      Math.min(180, Math.max(...corners.map(([longitude]) => longitude))),
      Math.min(90, Math.max(...corners.map(([, latitude]) => latitude))),
    ]
    if (bbox[0] >= bbox[2] || bbox[1] >= bbox[3]) return
    const types: GeographicFeatureType[] = level === 'city'
      ? ['road', 'green_space', 'waterway', 'water_body']
      : level === 'district'
        ? ['road', 'building', 'green_space', 'waterway', 'water_body', 'public_facility']
        : ['road', 'building', 'green_space', 'waterway', 'water_body', 'public_facility']
    const query = {
      bbox,
      types: types.filter((type) => type === 'road' ? layers.road : type === 'building' ? layers.building : type === 'green_space' ? layers.green_space : type === 'public_facility' ? layers.facility : layers.water),
      limit: level === 'city' ? 1200 : level === 'district' ? 2600 : 5000,
      simplify: level === 'city' ? 0.00012 : level === 'district' ? 0.000045 : 0.000006,
    }
    if (!query.types.length) {
      loader.current.cancel()
      setFeatures([])
      setFeaturesTruncated(false)
      setFeatureBusy(false)
      return
    }
    let active = true
    const timer = window.setTimeout(() => {
      setFeatureBusy(true); setFeatureError(null); setFeaturesTruncated(false)
      const request = loader.current.load(cityId, query, cityApi.geographicFeatures)
      request.promise.then((result) => {
        if (active && result) { setFeatures(result.features); setFeaturesTruncated(result.truncated) }
      })
        .catch((reason: unknown) => { if (active) setFeatureError(message(reason, 'Features could not be loaded for this camera view.')) })
        .finally(() => { if (active) setFeatureBusy(false) })
    }, 220)
    return () => { active = false; window.clearTimeout(timer); loader.current.cancel() }
  }, [cityId, cameraView, boundary, origin, projectedBounds, citySpan, layers])

  const fitCity = useCallback(() => {
    if (!projectedBounds) return
    setSelected(null)
    const target = { x: (projectedBounds.minX + projectedBounds.maxX) / 2, z: (projectedBounds.minZ + projectedBounds.maxZ) / 2 }
    setCameraView({ target, distance: Math.max(citySpan * 1.35, 100) })
    setFocusTarget(target)
    setResetIndex((value) => value + 1)
  }, [projectedBounds, citySpan])

  const matches = useMemo(() => {
    const value = search.trim().toLocaleLowerCase()
    return value ? features.filter((feature) => featureSearchText(feature).includes(value)).slice(0, 8) : []
  }, [features, search])

  const selectFeature = (feature: GeographicMapFeature) => {
    setSelected(feature); setSearch('')
    if (!origin) return
    const center = featurePositions(feature.geometry).reduce((sum, position) => {
      const point = geographicToLocal(position, origin)
      return { x: sum.x + point.x, z: sum.z + point.z }
    }, { x: 0, z: 0 })
    const count = Math.max(featurePositions(feature.geometry).length, 1)
    setFocusTarget({ x: center.x / count, z: center.z / count })
    setFocusRevision((value) => value + 1)
  }

  const statusLabel = status?.data_status === 'available' ? 'Features available · coverage unverified'
    : status?.data_status === 'partial' ? 'Import partial'
      : status?.data_status === 'boundary_only' ? 'Boundary only' : 'Geographic data unavailable'

  return <section className="overflow-hidden border border-line bg-panel">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
      <div><h2 className="text-sm font-medium text-white">{cityName} · Geographic 3D</h2><p className="mt-1 text-[10px] text-slate-500">Local azimuthal-equidistant projection · buildings use source geometry · heights retain provenance</p></div>
      <div className="flex flex-wrap items-center gap-2"><span role="status" className="border border-line px-2 py-1 text-[9px] text-slate-300">{busy ? 'Checking geographic data…' : statusLabel}</span><button onClick={onSwitch2D} className="border border-line px-2.5 py-1.5 text-[10px] text-slate-300 hover:border-teal/40">2D map</button></div>
    </header>
    <div className="relative h-[min(76vh,860px)] min-h-[560px] bg-[#101915]">
      {busy && <div className="absolute inset-0 z-20 grid place-items-center bg-[#101915]/80"><span className="flex items-center gap-2 text-xs text-slate-300"><LoaderCircle size={15} className="animate-spin text-teal" />Loading city boundary</span></div>}
      {!busy && !boundary && <div className="absolute inset-0 z-20 grid place-items-center px-6 text-center"><div className="max-w-md"><AlertCircle className="mx-auto text-amber" /><h3 className="mt-3 text-sm text-white">Geographic 3D unavailable</h3><p className="mt-2 text-xs leading-5 text-slate-400">{error ?? 'No validated geographic boundary is registered. No demonstration geometry is shown.'}</p><button onClick={() => setAttempt((value) => value + 1)} className="mt-4 border border-line px-3 py-2 text-xs text-slate-200">Retry</button></div></div>}
      {boundary && origin && projectedBounds && <>
        <Canvas shadows dpr={[1, 1.5]} camera={{ position: [0, 400, 550], fov: 38, near: 0.1, far: Math.max(citySpan * 6, 10000) }} gl={{ antialias: true, powerPreference: 'high-performance' }}>
          <Suspense fallback={null}>
            <color attach="background" args={['#101915']} />
            <fog attach="fog" args={['#101915', citySpan * 1.1, citySpan * 3]} />
            <ambientLight intensity={1.25} />
            <directionalLight position={[-citySpan * 0.25, citySpan * 0.5, citySpan * 0.3]} intensity={2.0} castShadow shadow-mapSize-width={2048} shadow-mapSize-height={2048} />
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[(projectedBounds.minX + projectedBounds.maxX) / 2, -1, (projectedBounds.minZ + projectedBounds.maxZ) / 2]} receiveShadow>
              <planeGeometry args={[projectedBounds.maxX - projectedBounds.minX, projectedBounds.maxZ - projectedBounds.minZ]} /><meshStandardMaterial color="#1b2521" roughness={1} />
            </mesh>
            <GeographicScene boundary={boundary} features={features} origin={origin} bounds={projectedBounds} layers={layers} showHeights={showHeights} onSelect={selectFeature} resetIndex={resetIndex} focusTarget={focusTarget} focusRevision={focusRevision} citySpan={citySpan} onCameraView={setCameraView} />
          </Suspense>
        </Canvas>
        <div className="absolute left-3 top-3 z-10 w-[min(260px,65vw)] border border-line bg-[#111821]/95 p-3 shadow-lg">
          <div className="relative flex items-center border-b border-line pb-2"><Search size={13} className="text-slate-500" /><input aria-label="Search loaded 3D features" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search loaded features" className="min-w-0 flex-1 bg-transparent px-2 text-[10px] text-slate-200 outline-none placeholder:text-slate-600" />{search && <button onClick={() => setSearch('')} aria-label="Clear search"><X size={12} /></button>}
            {search && <div className="absolute left-0 right-0 top-full z-20 max-h-52 overflow-auto border border-line bg-[#111821]">{matches.length ? matches.map((feature) => <button key={feature.id} onClick={() => selectFeature(feature)} className="block w-full truncate px-2 py-2 text-left text-[10px] text-slate-200 hover:bg-white/[.04]">{String(feature.properties.tags.name ?? feature.properties.attributes.name ?? feature.properties.feature_type)}</button>) : <p className="p-2 text-[9px] text-slate-500">No loaded feature matches.</p>}</div>}
          </div>
          <div className="mt-2 space-y-1">{([
            ['road', 'Roads'], ['building', 'Buildings'], ['green_space', 'Parks'], ['water', 'Water'], ['facility', 'Facilities'], ['boundary', 'Boundary'],
          ] as [keyof LayerFlags, string][]).map(([key, label]) => <label key={key} className="flex items-center gap-2 py-1 text-[10px] text-slate-300"><input type="checkbox" checked={layers[key]} onChange={() => setLayers((current) => ({ ...current, [key]: !current[key] }))} className="accent-teal" />{label}</label>)}
            <label className="flex items-center gap-2 border-t border-line pt-2 text-[10px] text-slate-300"><input type="checkbox" checked={showHeights} onChange={() => setShowHeights((value) => !value)} className="accent-teal" />Building height</label>
          </div>
        </div>
        <div className="absolute right-3 top-3 z-10 flex gap-1 border border-line bg-[#111821]/95 p-1"><button onClick={fitCity} aria-label="Fit city" className="grid h-8 w-8 place-items-center text-slate-300 hover:text-white"><LocateFixed size={14} /></button><button onClick={fitCity} aria-label="Reset camera" className="grid h-8 w-8 place-items-center text-slate-300 hover:text-white"><RotateCcw size={14} /></button></div>
        <div className="absolute bottom-3 left-3 z-10 border border-line bg-[#111821]/95 px-3 py-2 text-[9px] text-slate-300">{featureBusy ? 'Loading camera viewport…' : `${features.length.toLocaleString()} loaded · ${lod} detail`}{status && <span className="ml-2 text-slate-500">{status.feature_count.toLocaleString()} stored records</span>}</div>
        {featuresTruncated && <div className="absolute bottom-14 left-3 z-10 max-w-sm border border-amber/25 bg-[#111821]/95 px-3 py-2 text-[9px] leading-4 text-amber">Viewport reached the API feature limit. Zoom closer for smaller chunks; the displayed features are not a completeness claim.</div>}
        <div className="absolute right-3 top-14 z-10 max-w-[45%] border border-line bg-[#111821]/90 px-2.5 py-1.5 text-right text-[8px] leading-3 text-slate-500">{boundary.properties.attribution} · {boundary.properties.license_name}</div>
        {featureError && <div role="alert" className="absolute bottom-3 right-3 z-10 max-w-sm border border-amber/30 bg-[#171614]/95 px-3 py-2 text-[10px] text-amber">{featureError}</div>}
        {error && <div role="alert" className="absolute right-3 top-24 z-10 max-w-sm border border-amber/30 bg-[#171614]/95 px-3 py-2 text-[10px] text-amber">Import status error: {error}</div>}
        {selected && <FeaturePanel feature={selected} showHeights={showHeights} onClose={() => setSelected(null)} />}
        {status?.data_status === 'boundary_only' && !featureBusy && <div className="absolute left-1/2 top-20 z-10 -translate-x-1/2 border border-line bg-[#111821]/95 px-3 py-2 text-[10px] text-slate-300">Boundary loaded; no geographic features imported.</div>}
        {!featureBusy && features.length === 0 && status?.data_status !== 'boundary_only' && !featureError && <div className="absolute left-1/2 top-20 z-10 -translate-x-1/2 border border-line bg-[#111821]/95 px-3 py-2 text-[10px] text-slate-300">No geographic features in this camera viewport.</div>}
      </>}
    </div>
  </section>
}

function GeographicScene({ boundary, features, origin, bounds, layers, showHeights, onSelect, resetIndex, focusTarget, focusRevision, citySpan, onCameraView }: {
  boundary: GeographicBoundary; features: GeographicMapFeature[]; origin: GeographicOrigin
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number }; layers: LayerFlags
  showHeights: boolean; onSelect: (feature: GeographicMapFeature) => void
  resetIndex: number; focusTarget: LocalPoint | null; focusRevision: number; citySpan: number; onCameraView: (view: CameraView) => void
}) {
  const controls = useRef<OrbitControlsImpl>(null)
  const { camera } = useThree()
  const timer = useRef<number | undefined>(undefined)
  const desiredFocus = useRef<THREE.Vector3 | null>(null)
  const chunks = useMemo(() => buildBatchedChunks(features, origin, 1000, showHeights), [features, origin, showHeights])
  const boundaryLines = useMemo(() => makeBoundaryLines(boundary, origin), [boundary, origin])
  useEffect(() => () => { disposeBatchedChunks(chunks); boundaryLines.dispose() }, [chunks, boundaryLines])
  useEffect(() => {
    const target = new THREE.Vector3((bounds.minX + bounds.maxX) / 2, 0, (bounds.minZ + bounds.maxZ) / 2)
    if (controls.current) controls.current.target.copy(target)
    camera.position.set(target.x, citySpan * 0.95, target.z + citySpan * 1.05)
    camera.lookAt(target)
    camera.updateProjectionMatrix()
    controls.current?.update()
  }, [camera, bounds, citySpan, resetIndex])
  useEffect(() => {
    if (focusTarget) desiredFocus.current = new THREE.Vector3(focusTarget.x, 0, focusTarget.z)
  }, [focusTarget, focusRevision])
  useFrame(() => {
    const controlsState = controls.current
    const destination = desiredFocus.current
    if (!controlsState || !destination) return
    const target = controlsState.target
    const dx = destination.x - target.x, dz = destination.z - target.z
    if (Math.hypot(dx, dz) < 0.5) { desiredFocus.current = null; return }
    const shiftX = dx * 0.14, shiftZ = dz * 0.14
    target.x += shiftX; target.z += shiftZ
    camera.position.x += shiftX; camera.position.z += shiftZ
    controlsState.update()
  })
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const onControlChange = () => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      const target = controls.current?.target
      if (!target) return
      onCameraView({ target: { x: target.x, z: target.z }, distance: camera.position.distanceTo(target) })
    }, 180)
  }
  const pick = (event: { point: THREE.Vector3 }) => {
    const point = { x: event.point.x, z: event.point.z }
    const candidate = [...features].reverse().find((feature) => feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon'
      ? featureContainsLocalPoint(feature, point, origin)
      : feature.properties.feature_type === 'road' ? nearFeatureLine(feature, point, origin, 12)
        : feature.properties.feature_type === 'public_facility' && featurePositions(feature.geometry).some((position) => {
          const local = geographicToLocal(position, origin)
          return Math.hypot(local.x - point.x, local.z - point.z) < 16
        }))
    if (candidate) onSelect(candidate)
  }
  return <>
    {layers.boundary && <lineSegments geometry={boundaryLines} position={[0, 0.2, 0]}><lineBasicMaterial color="#8eb89c" transparent opacity={0.88} /></lineSegments>}
    {chunks.filter(({ layer }) => layers[layer]).map(({ key, layer, geometry }) => <mesh key={key} geometry={geometry} onClick={pick} castShadow={layer === 'building' && showHeights} receiveShadow frustumCulled>
      <meshStandardMaterial color={colors[layer]} roughness={layer === 'water' ? 0.34 : 0.86} metalness={layer === 'water' ? 0.08 : 0.02} side={THREE.DoubleSide} />
    </mesh>)}
    <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.09} minDistance={Math.max(citySpan * 0.006, 40)} maxDistance={citySpan * 3} maxPolarAngle={Math.PI / 2.04} onChange={onControlChange} />
  </>
}

function makeBoundaryLines(boundary: GeographicBoundary, origin: GeographicOrigin): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry()
  const positions: number[] = []
  const polygons = boundary.geometry.type === 'Polygon' ? [boundary.geometry.coordinates]
    : boundary.geometry.type === 'MultiPolygon' ? boundary.geometry.coordinates : []
  for (const ring of polygons.flatMap((polygon) => polygon)) {
    const points = ring.map((position) => geographicToLocal(position, origin))
    for (let index = 0; index + 1 < points.length; index += 1) {
      positions.push(points[index].x, 0, points[index].z, points[index + 1].x, 0, points[index + 1].z)
    }
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  return geometry
}

function nearFeatureLine(feature: GeographicMapFeature, point: LocalPoint, origin: GeographicOrigin, tolerance: number): boolean {
  const lines = feature.geometry.type === 'LineString' ? [feature.geometry.coordinates]
    : feature.geometry.type === 'MultiLineString' ? feature.geometry.coordinates : []
  return lines.some((line) => line.some((position, index) => {
    if (index === 0) return false
    const a = geographicToLocal(line[index - 1], origin), b = geographicToLocal(position, origin)
    const dx = b.x - a.x, dz = b.z - a.z
    const lengthSq = dx * dx + dz * dz || 1
    const ratio = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSq))
    return Math.hypot(point.x - (a.x + ratio * dx), point.z - (a.z + ratio * dz)) < tolerance
  }))
}

function FeaturePanel({ feature, showHeights, onClose }: { feature: GeographicMapFeature; showHeights: boolean; onClose: () => void }) {
  const height = feature.properties.feature_type === 'building' ? resolveBuildingHeight(feature) : null
  const name = String(feature.properties.tags.name ?? feature.properties.attributes.name ?? feature.properties.feature_type.replace(/_/g, ' '))
  return <aside className="absolute bottom-3 right-3 z-10 max-h-[55%] w-[min(310px,75vw)] overflow-auto border border-line bg-[#111821]/[.97] p-4 shadow-xl">
    <div className="flex items-start justify-between gap-3"><div><div className="text-[9px] uppercase tracking-widest text-teal">{feature.properties.feature_type.replace(/_/g, ' ')}</div><h3 className="mt-1 text-xs font-medium text-white">{name}</h3></div><button onClick={onClose} aria-label="Close feature details"><X size={14} className="text-slate-400" /></button></div>
    {height && <div className={`mt-3 border p-2.5 ${height.kind === 'sourced' ? 'border-line' : 'border-amber/25 bg-amber/[.04]'}`}><div className="flex items-center gap-1.5 text-[9px] uppercase tracking-wider text-slate-400"><Building2 size={12} />{height.kind === 'sourced' ? 'Sourced height' : height.kind === 'estimated' ? 'Estimated height' : 'Display fallback'}</div><p className="mt-1 text-xs text-white">{height.meters} m</p><p className="mt-1 text-[9px] leading-4 text-slate-500">{height.explanation}</p>{!showHeights && <p className="mt-1 text-[9px] text-slate-500">Scene currently uses uniform 6 m massing.</p>}</div>}
    <dl className="mt-3 space-y-1.5 border-t border-line pt-3 text-[9px]">{[
      ['Dataset', feature.properties.source_dataset], ['Attribution', feature.properties.attribution], ['License', feature.properties.license_name],
      ['OSM element', feature.properties.osm_element_id ? `${feature.properties.osm_element_type} ${feature.properties.osm_element_id}` : 'Not recorded'],
    ].map(([label, value]) => <div key={label} className="flex justify-between gap-2"><dt className="text-slate-500">{label}</dt><dd className="max-w-[70%] text-right text-slate-300">{value}</dd></div>)}</dl>
  </aside>
}

function message(reason: unknown, fallback: string) {
  return reason instanceof Error ? reason.message : fallback
}

