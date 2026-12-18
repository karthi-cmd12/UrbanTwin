import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Line, OrbitControls } from '@react-three/drei'
import * as THREE from 'three'
import {
  Box, Check, ChevronDown, CircleAlert, Compass, Layers3, LoaderCircle,
  Maximize2, Minimize2, Moon, MousePointer2, RefreshCw, RotateCcw, Sun, X,
} from 'lucide-react'
import { StatusTag } from '../../components/ui/StatusTag'
import type { Building, CityMap, Intersection, Road, Sensor, UtilityAsset } from '../../lib/cityApi'
import type { TrafficSnapshot, TrafficVehicle } from '../../lib/cityApi'
import type { EnergySnapshot } from '../../lib/cityApi'
import type { WaterPipeline, WaterSnapshot } from '../../lib/cityApi'
import type { DisasterIncident, DisasterSnapshot, EmergencyUnit, EvacuationRoute, FloodZone, SafeZone } from '../../lib/cityApi'
import { createCitySpatialLayout, createGreenSpaceSites, mapToScenePoint, roadCorridorPolygon, SIDEWALK_WIDTH_M, validateVehiclePaths, vehicleTravelForward, type CitySpatialLayout } from './spatialLayout'

type Selectable = Building | Intersection | Road | UtilityAsset | Sensor | TrafficVehicle | WaterPipeline | DisasterIncident | EmergencyUnit | EvacuationRoute | FloodZone | SafeZone
type Selection = { kind: string; item: Selectable }
type Layers = { roads: boolean; buildings: boolean; intersections: boolean; signals: boolean; utilities: boolean; sensors: boolean; traffic: boolean; vehicles: boolean; energy: boolean; water: boolean; flood: boolean; fire: boolean; evacuation: boolean; response: boolean; environment: boolean }
const initialLayers: Layers = { roads: true, buildings: true, intersections: true, signals: true, utilities: true, sensors: true, traffic: true, vehicles: true, energy: true, water: true, flood: true, fire: true, evacuation: true, response: true, environment: true }
const buildingColors: Record<Building['category'], string> = {
  residential: '#d1f36a', commercial: '#82bea3', industrial: '#dfb96b', hospital: '#d88978', educational: '#98aa8d',
}
const utilityColors: Record<UtilityAsset['asset_type'], string> = {
  substation: '#dfb96b', transformer: '#f0d290', water_treatment: '#77a9a0', reservoir: '#77a9a0', pump_station: '#99c6b0',
}
const worldPoint = (x: number, y: number, centerX = 450, centerY = 360): [number, number, number] => mapToScenePoint(x, y, centerX, centerY)
const titleCase = (value: string) => value.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
const severityColor = (severity: string) => severity === 'CRITICAL' ? '#ed7474' : severity === 'HIGH' ? '#e27770' : severity === 'MODERATE' ? '#dfb96b' : '#82bea3'

function isWebGLAvailable() {
  try {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('webgl2') ?? canvas.getContext('webgl')
    if (!context) return false
    context.getExtension('WEBGL_lose_context')?.loseContext()
    return true
  } catch { return false }
}

function CityCanvas({ data, layout, traffic, energy, water, disaster, layers, onSelect, night, quality, selection }: { data: CityMap; layout: CitySpatialLayout<Building>; traffic: TrafficSnapshot | null; energy: EnergySnapshot | null; water: WaterSnapshot | null; disaster: DisasterSnapshot | null; layers: Layers; onSelect: (kind: string, item: Selectable) => void; night: boolean; quality: 'low' | 'medium' | 'high' | 'ultra'; selection: Selection | null }) {
  const point = (x: number, y: number) => worldPoint(x, y, data.city.center_x, data.city.center_y)
  const conditions = new Map(traffic?.roads.map((road) => [road.road_id, road]) ?? [])
  const signals = new Map(traffic?.signals.map((signal) => [signal.intersection_id, signal]) ?? [])
  const energyAssets = new Map(energy?.assets.map((asset) => [asset.id, asset]) ?? [])
  const waterAssets = new Map(water?.assets.map((asset) => [asset.id, asset]) ?? [])
  const affectedBuildings = new Set(disaster?.incidents.filter((incident) => !incident.resolved).flatMap((incident) => incident.affected_building_ids) ?? [])
  const hazardRoads = new Set(disaster?.hazard_road_ids ?? [])
  const blockedRoads = new Set(disaster?.closed_road_ids ?? [])
  const roadById = new Map(data.roads.map((road) => [road.id, road]))
  const pixelRatio = quality === 'low' ? 1 : quality === 'medium' ? 1.25 : quality === 'high' ? 1.6 : 2
  return <Canvas shadows={quality === 'high' || quality === 'ultra'} dpr={[1, pixelRatio]} camera={{ position: [10, 13, 12], fov: 38 }} gl={{ antialias: quality !== 'low', powerPreference: quality === 'low' ? 'low-power' : 'high-performance', toneMapping: THREE.ACESFilmicToneMapping }}>
    <color attach="background" args={[night ? '#07101a' : '#91b5ca']} /><fog attach="fog" args={[night ? '#101d2b' : '#a7c2d0', 12, 25]} />
    <ambientLight intensity={night ? 0.28 : 0.68} color={night ? '#8eb6e8' : '#e4f3ff'} />
    <hemisphereLight args={[night ? '#526b91' : '#d7edff', '#343a35', night ? 0.42 : 0.58]} />
    <directionalLight position={[-7, 14, 5]} intensity={night ? 0.65 : 2.25} color={night ? '#adc9ff' : '#fff0d9'} castShadow={quality === 'high' || quality === 'ultra'} shadow-mapSize-width={quality === 'ultra' ? 2048 : 1024} shadow-mapSize-height={quality === 'ultra' ? 2048 : 1024} />
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.12, 0]} receiveShadow><planeGeometry args={[22, 18]} /><meshStandardMaterial color={night ? '#17251f' : '#66796a'} roughness={0.98} /></mesh>
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.105, 0]}><planeGeometry args={[19, 15]} /><meshStandardMaterial color={night ? '#1c2c28' : '#78907a'} roughness={0.9} /></mesh>
    <gridHelper args={[18, 18, '#6a8176', '#728579']} position={[0, -0.095, 0]} />
    {layers.roads && data.roads.map((road) => { const condition = layers.traffic ? conditions.get(road.id) : undefined; const route = traffic?.last_optimized_route?.road_ids.includes(road.id); const blocked = blockedRoads.has(road.id); const hazard = hazardRoads.has(road.id); const roadPoints = road.coordinates.map(([x, y]) => point(x, y)); const color = condition?.closed || blocked ? '#9d4549' : hazard ? '#92743d' : route ? '#6f852f' : condition?.congestion_level === 'high' ? '#8d4947' : condition?.congestion_level === 'moderate' ? '#92743d' : '#30363a'; return <group key={road.id}><CorridorMesh road={road} width={road.lanes * 3.5 + SIDEWALK_WIDTH_M * 2} centerX={data.city.center_x} centerY={data.city.center_y} color="#6e756f" /><CorridorMesh road={road} width={road.lanes * 3.5} centerX={data.city.center_x} centerY={data.city.center_y} color={color} onClick={() => onSelect('Road segment', road)} /><Line points={roadPoints.map(([x, ,z]) => [x, 0.054, z])} color="#d4d3bd" lineWidth={1.15} dashed dashSize={0.16} gapSize={0.16} /></group> })}
    {layers.roads && <RoadFurniture roads={data.roads} centerX={data.city.center_x} centerY={data.city.center_y} />}
    {layers.environment && <CityGreenery roads={data.roads} intersections={data.intersections} centerX={data.city.center_x} centerY={data.city.center_y} buildings={layout.buildings} />}
    {layers.water && water?.pipelines.map((pipe) => <Line key={pipe.id} points={pipe.coordinates.map(([x, y]) => { const p = point(x, y); return [p[0], 0.09, p[2]] })} color={pipe.operational_status === 'normal' ? '#56c9bd' : pipe.operational_status === 'leaking' || pipe.operational_status === 'failed' ? '#e4a56c' : '#72847e'} lineWidth={pipe.operational_status === 'normal' ? 2.2 : 3} dashed={pipe.operational_status === 'isolated' || pipe.operational_status === 'failed'} dashSize={0.12} gapSize={0.08} onClick={(event) => { event.stopPropagation(); onSelect('Water pipeline', pipe) }} />)}
    {layers.flood && disaster?.flood_zones.map((zone) => { const p = point(zone.x, zone.y); return <mesh key={zone.id} rotation={[-Math.PI / 2, 0, 0]} position={[p[0], 0.055, p[2]]} onClick={(event) => { event.stopPropagation(); onSelect('Flood zone', zone) }}><circleGeometry args={[zone.radius_m / 70, 24]} /><meshBasicMaterial color={severityColor(zone.severity)} transparent opacity={0.2 + Math.min(0.35, zone.depth_m)} depthWrite={false} /></mesh>})}
    {layers.fire && disaster?.incidents.filter((incident) => incident.incident_type === 'fire' && !incident.resolved).map((incident) => { const p = point(incident.x, incident.y); return <mesh key={incident.id} rotation={[Math.PI / 2, 0, 0]} position={[p[0], 0.11, p[2]]} onClick={(event) => { event.stopPropagation(); onSelect('Fire incident', incident) }}><torusGeometry args={[(incident.hazard_radius_m ?? 20) / 70, 0.025, 6, 48]} /><meshBasicMaterial color={severityColor(incident.severity)} transparent opacity={0.8} /></mesh>})}
    {layers.evacuation && disaster?.safe_zones.filter((zone) => zone.safety_status === 'available').map((zone) => { const p = point(zone.x, zone.y); return <mesh key={zone.id} position={[p[0], 0.13, p[2]]} onClick={(event) => { event.stopPropagation(); onSelect('Safe zone', zone) }}><cylinderGeometry args={[0.17, 0.17, 0.08, 6]} /><meshStandardMaterial color="#56c9bd" emissive="#1d8d85" emissiveIntensity={0.5} /></mesh>})}
    {layers.evacuation && disaster?.active_evacuation_routes.map((route) => <Line key={route.id} points={route.intersection_ids.map((id) => { const node = data.intersections.find((item) => item.id === id); return node ? point(node.x, node.y) : null }).filter((point): point is [number, number, number] => point !== null)} color="#d1f36a" lineWidth={2.5} dashed dashSize={0.16} gapSize={0.1} onClick={(event) => { event.stopPropagation(); onSelect('Evacuation route', route) }} />)}
    {layers.response && disaster?.emergency_units.filter((unit) => !unit.available).map((unit) => <group key={unit.id}><Line points={unit.assigned_route_road_ids.map((id, index) => { const road = roadById.get(id); if (!road) return null; const pair = unit.route_intersection_ids.slice(index, index + 2); const reverse = pair[0] && road.start_intersection_id !== pair[0]; return (reverse ? [...road.coordinates].reverse() : road.coordinates).map(([x, y]) => point(x, y)) }).flat().filter((p): p is [number, number, number] => p !== null)} color="#7aa8ff" lineWidth={2} dashed dashSize={0.12} gapSize={0.08} /><mesh position={point(unit.x, unit.y)} onClick={(event) => { event.stopPropagation(); onSelect('Emergency unit', unit) }}><octahedronGeometry args={[0.11, 0]} /><meshStandardMaterial color="#7aa8ff" emissive="#2455a8" emissiveIntensity={0.5} /></mesh></group>)}
    {layers.buildings && layout.buildings.map((building) => <BuildingModel key={building.id} building={building} affected={affectedBuildings.has(building.id)} night={night} selected={selection?.item.id === building.id} centerX={data.city.center_x} centerY={data.city.center_y} onSelect={() => onSelect('Building', data.buildings.find((item) => item.id === building.id) ?? building)} />)}
    {layers.intersections && data.intersections.map((node) => <mesh key={node.id} position={[point(node.x, node.y)[0], 0.065, point(node.x, node.y)[2]]} onClick={(event) => { event.stopPropagation(); onSelect('Intersection', node) }}>
      <cylinderGeometry args={[0.08, 0.08, 0.07, 12]} /><meshStandardMaterial color="#e4e7dc" roughness={0.8} />
    </mesh>)}
    {layers.signals && data.signals.map((node) => { const state = signals.get(node.id)?.state; const color = state === 'red' ? '#ed7474' : state === 'amber' ? '#dfb96b' : state === 'green' ? '#82bea3' : '#d1f36a'; const p = point(node.x, node.y); return <mesh key={node.id} position={[p[0], 0.12, p[2]]} onClick={(event) => { event.stopPropagation(); onSelect('Signalized intersection', node) }}>
      <sphereGeometry args={[0.095, 12, 10]} /><meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.32} />
    </mesh> })}
    {layers.utilities && data.utility_assets.map((asset) => { const live = layers.energy ? energyAssets.get(asset.id) : undefined; const waterLive = layers.water ? waterAssets.get(asset.id) : undefined; const color = waterLive?.operational_status === 'failed' ? '#ed7474' : live?.operational_status === 'failed' || live?.operational_status === 'interrupted' ? '#ed7474' : live?.health === 'overloaded' ? '#dfb96b' : utilityColors[asset.asset_type]; return <group key={asset.id}>
      <mesh position={[point(asset.x, asset.y)[0], 0.2, point(asset.x, asset.y)[2]]} onClick={(event) => { event.stopPropagation(); onSelect('Utility asset', asset) }}><boxGeometry args={[0.34, 0.38, 0.34]} /><meshStandardMaterial color={color} roughness={0.65} emissive={live?.health === 'failed' || live?.health === 'interrupted' || live?.overloaded ? color : '#000000'} emissiveIntensity={0.42} /></mesh>
      {live && live.health !== 'nominal' && <mesh position={[point(asset.x, asset.y)[0], 0.095, point(asset.x, asset.y)[2]]}><torusGeometry args={[0.27, 0.025, 6, 20]} /><meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.55} /></mesh>}
    </group> })}
    {layers.sensors && data.sensors.map((sensor) => { const p = point(sensor.x, sensor.y); return <mesh key={sensor.id} position={[p[0], 0.13, p[2]]} onClick={(event) => { event.stopPropagation(); onSelect('Sensor location', sensor) }}>
      <sphereGeometry args={[0.055, 10, 8]} /><meshStandardMaterial color="#b8d7a0" emissive="#82bea3" emissiveIntensity={0.28} />
    </mesh> })}
    {layers.vehicles && traffic?.vehicles.map((vehicle) => { const road = roadById.get(vehicle.current_road_id); return <MovingVehicle key={vehicle.id} vehicle={vehicle} centerX={data.city.center_x} centerY={data.city.center_y} road={road} forward={road ? vehicleTravelForward(road, vehicle.route_road_ids, vehicle.destination_intersection_id, data.roads) : true} onSelect={() => onSelect('Traffic vehicle', vehicle)} /> })}
    <CameraFocus selection={selection} centerX={data.city.center_x} centerY={data.city.center_y} />
    <OrbitControls makeDefault enableDamping dampingFactor={0.08} rotateSpeed={0.55} zoomSpeed={0.7} minDistance={7} maxDistance={28} maxPolarAngle={Math.PI / 2.04} target={[0, 0, 0]} />
  </Canvas>
}

function BuildingModel({ building, affected, night, selected, centerX, centerY, onSelect }: { building: Building; affected: boolean; night: boolean; selected: boolean; centerX: number; centerY: number; onSelect: () => void }) {
  const width = Math.max(0.22, building.footprint_width_m / 70)
  const depth = Math.max(0.22, building.footprint_depth_m / 70)
  const floors = Math.max(1, building.floors)
  const height = Math.min(2.3, Math.max(0.28, floors * 0.075))
  const [x, , z] = worldPoint(building.x, building.y, centerX, centerY)
  const base = buildingColors[building.category]
  const rows = Math.min(floors, 12)
  const columns = Math.max(2, Math.min(8, Math.floor(width / 0.11)))
  return <group position={[x, 0, z]} onClick={(event) => { event.stopPropagation(); onSelect() }}>
    <mesh position={[0, height / 2, 0]} castShadow receiveShadow><boxGeometry args={[width, height, depth]} /><meshStandardMaterial color={base} roughness={0.72} /></mesh>
    {selected && <mesh position={[0, height / 2, 0]}><boxGeometry args={[width + 0.025, height + 0.025, depth + 0.025]} /><meshBasicMaterial color="#ffffff" wireframe transparent opacity={0.38} /></mesh>}
    <mesh position={[0, height + 0.025, 0]} castShadow><boxGeometry args={[width * 1.06, 0.05, depth * 1.06]} /><meshStandardMaterial color="#555d58" roughness={0.8} /></mesh>
    <FacadeWindows width={width} depth={depth} height={height} rows={rows} columns={columns} bothSides={building.category === 'commercial'} night={night} />
    {building.category === 'industrial' && <group position={[width * 0.24, height + 0.12, -depth * 0.2]}><mesh castShadow><boxGeometry args={[width * 0.18, 0.2, depth * 0.16]} /><meshStandardMaterial color="#727772" /></mesh><mesh position={[0, 0.14, 0]}><cylinderGeometry args={[0.045, 0.055, 0.22, 8]} /><meshStandardMaterial color="#555c59" /></mesh></group>}
    {(building.category === 'hospital' || building.category === 'educational') && <mesh position={[0, 0.16, depth / 2 + 0.025]}><boxGeometry args={[width * 0.27, 0.12, 0.04]} /><meshStandardMaterial color={building.category === 'hospital' ? '#e56f70' : '#d6bc79'} emissive={building.category === 'hospital' ? '#7b2529' : '#000000'} /></mesh>}
    {affected && <mesh position={[0, height + 0.09, 0]}><sphereGeometry args={[0.055, 8, 6]} /><meshStandardMaterial color="#ed7474" emissive="#ed7474" emissiveIntensity={0.7} /></mesh>}
  </group>
}

function FacadeWindows({ width, depth, height, rows, columns, bothSides, night }: { width: number; depth: number; height: number; rows: number; columns: number; bothSides: boolean; night: boolean }) {
  const count = rows * columns * (bothSides ? 2 : 1)
  const mesh = useRef<THREE.InstancedMesh>(null)
  const geometry = useMemo(() => new THREE.PlaneGeometry(0.052, 0.045), [])
  const material = useMemo(() => new THREE.MeshStandardMaterial({ color: night ? '#f6d58c' : '#91bbbe', emissive: night ? '#e5b75d' : '#000000', emissiveIntensity: night ? 0.35 : 0, roughness: 0.28 }), [night])
  useLayoutEffect(() => {
    if (!mesh.current) return
    const transform = new THREE.Object3D()
    let index = 0
    for (let side = 0; side < (bothSides ? 2 : 1); side += 1) {
      for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          transform.position.set(((column + 0.5) / columns - 0.5) * width * 0.82, 0.08 + row * (height * 0.78 / rows), side === 0 ? depth / 2 + 0.006 : -depth / 2 - 0.006)
          transform.rotation.set(0, side === 0 ? 0 : Math.PI, 0)
          transform.updateMatrix()
          mesh.current.setMatrixAt(index++, transform.matrix)
        }
      }
    }
    mesh.current.instanceMatrix.needsUpdate = true
  }, [bothSides, columns, depth, height, rows, width])
  return <instancedMesh ref={mesh} args={[geometry, material, count]} />
}

function MovingVehicle({ vehicle, centerX, centerY, road, forward, onSelect }: { vehicle: TrafficVehicle; centerX: number; centerY: number; road?: Road; forward: boolean; onSelect: () => void }) {
  const group = useRef<THREE.Group>(null)
  const wheels = useRef<THREE.Group[]>([])
  const current = useRef(new THREE.Vector3(...worldPoint(vehicle.x, vehicle.y, centerX, centerY)))
  const previous = useRef(current.current.clone())
  const from = road?.coordinates[0]
  const to = road?.coordinates[road.coordinates.length - 1]
  const heading = from && to ? Math.atan2(-((to[0] - from[0]) * (forward ? 1 : -1)), -((to[1] - from[1]) * (forward ? 1 : -1))) : 0
  useFrame((_, delta) => {
    if (!group.current) return
    const target = new THREE.Vector3(...worldPoint(vehicle.x, vehicle.y, centerX, centerY))
    current.current.lerp(target, 1 - Math.exp(-Math.min(delta, 0.1) * 7))
    group.current.position.copy(current.current)
    const angleDelta = THREE.MathUtils.euclideanModulo(heading - group.current.rotation.y + Math.PI, Math.PI * 2) - Math.PI
    group.current.rotation.y += angleDelta * (1 - Math.exp(-Math.min(delta, 0.1) * 5))
    const moved = current.current.distanceTo(previous.current)
    for (const wheel of wheels.current) wheel.rotation.x += moved / 0.025
    previous.current.copy(current.current)
  })
  const isTransit = vehicle.vehicle_type === 'transit'
  const isService = vehicle.vehicle_type === 'service'
  const color = isService ? '#e9d35b' : isTransit ? '#49bac0' : '#dce2e5'
  return <group ref={group} onClick={(event) => { event.stopPropagation(); onSelect() }}>
    <mesh position={[0, 0.045, 0]} castShadow><boxGeometry args={[isTransit ? 0.2 : 0.14, 0.08, isTransit ? 0.38 : 0.25]} /><meshStandardMaterial color={color} metalness={0.28} roughness={0.38} /></mesh>
    <mesh position={[0, 0.105, -0.015]}><boxGeometry args={[0.115, 0.07, 0.16]} /><meshStandardMaterial color="#243845" metalness={0.15} roughness={0.2} /></mesh>
    {[-1, 1].flatMap((side, sideIndex) => [-1, 1].map((axle, axleIndex) => { const index = sideIndex * 2 + axleIndex; return <group key={`${side}-${axle}`} ref={(wheel) => { if (wheel) wheels.current[index] = wheel; else delete wheels.current[index] }} position={[side * 0.073, 0.03, axle * 0.075]}><mesh rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.025, 0.025, 0.018, 8]} /><meshStandardMaterial color="#15191c" roughness={0.95} /></mesh></group> }))}
    <mesh position={[0, 0.055, -0.19]}><boxGeometry args={[0.045, 0.018, 0.012]} /><meshStandardMaterial color="#f7e7a1" emissive="#f7e7a1" emissiveIntensity={0.5} /></mesh>
  </group>
}

function CorridorMesh({ road, width, centerX, centerY, color, onClick }: { road: Road; width: number; centerX: number; centerY: number; color: string; onClick?: () => void }) {
  const shape = useMemo(() => {
    const polygon = roadCorridorPolygon(road, width)
    const result = new THREE.Shape()
    polygon.forEach((point, index) => {
      const [x, , z] = worldPoint(point.x, point.y, centerX, centerY)
      if (index === 0) result.moveTo(x, -z)
      else result.lineTo(x, -z)
    })
    result.closePath()
    return result
  }, [centerX, centerY, road, width])
  return <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.006, 0]} onClick={(event) => { if (!onClick) return; event.stopPropagation(); onClick() }} receiveShadow><shapeGeometry args={[shape]} /><meshStandardMaterial color={color} roughness={0.94} /></mesh>
}

function RoadFurniture({ roads, centerX, centerY }: { roads: Road[]; centerX: number; centerY: number }) {
  return <>{roads.filter((_, index) => index % 2 === 0).map((road) => {
    const [start, end] = road.coordinates
    if (!start || !end) return null
    const dx = end[0] - start[0]
    const dy = end[1] - start[1]
    const length = Math.hypot(dx, dy) || 1
    const offset = road.lanes * 3.5 / 2 + SIDEWALK_WIDTH_M + 1
    const positions = [0.22, 0.78].map((fraction) => worldPoint(start[0] + dx * fraction - dy / length * offset, start[1] + dy * fraction + dx / length * offset, centerX, centerY))
    return positions.map((position, index) => <group key={`${road.id}-lamp-${index}`} position={position}>
      <mesh position={[0, 0.22, 0]}><cylinderGeometry args={[0.008, 0.012, 0.44, 5]} /><meshStandardMaterial color="#66716c" /></mesh>
      <mesh position={[0.08, 0.43, 0]}><boxGeometry args={[0.18, 0.025, 0.035]} /><meshStandardMaterial color="#a0aa91" emissive="#ffcf79" emissiveIntensity={0.34} /></mesh>
    </group>)
  })}</>
}

function CityGreenery({ roads, intersections, centerX, centerY, buildings }: { roads: Road[]; intersections: Intersection[]; centerX: number; centerY: number; buildings: Building[] }) {
  const sites = useMemo(() => createGreenSpaceSites(roads, intersections, buildings), [buildings, intersections, roads])
  return <>{sites.flatMap((site, index) => [-4, 4].map((offset) => {
    const point = worldPoint(site.x + offset, site.y - offset * 0.35, centerX, centerY)
    return <group key={`tree-${index}-${offset}`} position={point}>
      <mesh position={[0, 0.12, 0]}><cylinderGeometry args={[0.018, 0.025, 0.24, 6]} /><meshStandardMaterial color="#665342" /></mesh>
      <mesh position={[0, 0.29, 0]} castShadow><coneGeometry args={[0.12, 0.32, 7]} /><meshStandardMaterial color="#547457" roughness={0.9} /></mesh>
    </group>
  }))}</>
}

function CameraFocus({ selection, centerX, centerY }: { selection: Selection | null; centerX: number; centerY: number }) {
  const { camera, controls } = useThree() as { camera: THREE.Camera; controls: unknown }
  useEffect(() => {
    const item = selection?.item as (Selectable & { x?: number; y?: number }) | undefined
    if (item?.x == null || item.y == null) return
    const [x, , z] = worldPoint(item.x, item.y, centerX, centerY)
    const target = new THREE.Vector3(x, 0, z)
    camera.position.set(target.x + 5, 7, target.z + 6)
    camera.lookAt(target)
    const orbit = controls as { target?: THREE.Vector3; update?: () => void } | null
    orbit?.target?.copy(target)
    orbit?.update?.()
  }, [camera, centerX, centerY, controls, selection])
  return null
}

function CityMap2D({ data, layout, traffic, energy, water, disaster, layers, selection, onSelect }: { data: CityMap; layout: CitySpatialLayout<Building>; traffic: TrafficSnapshot | null; energy: EnergySnapshot | null; water: WaterSnapshot | null; disaster: DisasterSnapshot | null; layers: Layers; selection: Selection | null; onSelect: (kind: string, item: Selectable) => void }) {
  const selectedId = selection?.item.id
  const greenSites = useMemo(() => createGreenSpaceSites(data.roads, data.intersections, layout.buildings), [data.intersections, data.roads, layout.buildings])
  const svgRef = useRef<SVGSVGElement>(null)
  const drag = useRef<{ id: number; x: number; y: number; view: [number, number, number, number] } | null>(null)
  const [viewBox, setViewBox] = useState<[number, number, number, number]>([-30, -30, 960, 780])
  useEffect(() => setViewBox([layout.bounds.minX - 30, layout.bounds.minY - 30, layout.bounds.maxX - layout.bounds.minX + 60, layout.bounds.maxY - layout.bounds.minY + 60]), [layout])
  const zoomMap = (event: React.WheelEvent<SVGSVGElement>) => {
    event.preventDefault()
    const bounds = svgRef.current?.getBoundingClientRect()
    if (!bounds) return
    const factor = event.deltaY > 0 ? 1.14 : 1 / 1.14
    setViewBox(([x, y, width, height]) => {
      const anchorX = x + (event.clientX - bounds.left) / bounds.width * width
      const anchorY = y + (event.clientY - bounds.top) / bounds.height * height
      const nextWidth = Math.max(120, Math.min(2400, width * factor))
      const nextHeight = Math.max(96, Math.min(1950, height * factor))
      return [anchorX - (anchorX - x) * nextWidth / width, anchorY - (anchorY - y) * nextHeight / height, nextWidth, nextHeight]
    })
  }
  const beginPan = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!event.altKey && event.button !== 1) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, view: viewBox }
  }
  const movePan = (event: React.PointerEvent<SVGSVGElement>) => {
    const active = drag.current
    const bounds = svgRef.current?.getBoundingClientRect()
    if (!active || active.id !== event.pointerId || !bounds) return
    const dx = (event.clientX - active.x) * active.view[2] / bounds.width
    const dy = (event.clientY - active.y) * active.view[3] / bounds.height
    setViewBox([active.view[0] - dx, active.view[1] - dy, active.view[2], active.view[3]])
  }
  const endPan = (event: React.PointerEvent<SVGSVGElement>) => {
    if (drag.current?.id !== event.pointerId) return
    drag.current = null
    event.currentTarget.releasePointerCapture(event.pointerId)
  }
  const conditions = new Map(traffic?.roads.map((road) => [road.road_id, road]) ?? [])
  const affectedBuildings = new Set(disaster?.incidents.filter((incident) => !incident.resolved).flatMap((incident) => incident.affected_building_ids) ?? [])
  const hazardRoads = new Set(disaster?.hazard_road_ids ?? [])
  const blockedRoads = new Set(disaster?.closed_road_ids ?? [])
  const exposedUtilities = new Set(disaster?.affected_utilities.map((asset) => asset.id) ?? [])
  return <svg ref={svgRef} viewBox={viewBox.join(' ')} onWheel={zoomMap} onPointerDown={beginPan} onPointerMove={movePan} onPointerUp={endPan} onPointerCancel={endPan} className="h-full w-full touch-none" role="img" aria-label={`Interactive 2D map of ${data.city.name}; hold Alt and drag to pan, scroll to zoom`}>
    <defs><pattern id="city-map-grid" width="36" height="36" patternUnits="userSpaceOnUse"><path d="M36 0H0V36" fill="none" stroke="#22271d" strokeWidth="1" /></pattern></defs>
    <rect width="900" height="720" fill="#0b0e09" /><rect width="900" height="720" fill="url(#city-map-grid)" />
    {layers.roads && data.roads.map((road) => { const condition = layers.traffic ? conditions.get(road.id) : undefined; const highlighted = traffic?.last_optimized_route?.road_ids.includes(road.id); const blocked = blockedRoads.has(road.id); const hazard = hazardRoads.has(road.id); const color = condition?.closed || blocked ? '#793b41' : hazard ? '#77603b' : highlighted ? '#566b2d' : condition?.congestion_level === 'high' ? '#7a403d' : condition?.congestion_level === 'moderate' ? '#77603b' : '#30383c'; const centerLine = road.coordinates.map(([x, y]) => `${x},${y}`).join(' '); const corridor = (width: number) => roadCorridorPolygon(road, width).map((point) => `${point.x},${point.y}`).join(' '); return <g key={road.id} role="button" tabIndex={0} aria-label={`${road.name}, ${blocked ? 'hazard blocked' : hazard ? 'hazard affected' : condition?.closed ? 'traffic closed' : 'open'}`} onClick={() => onSelect('Road segment', road)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') onSelect('Road segment', road) }} className="cursor-pointer"><polygon points={corridor(road.lanes * 3.5 + SIDEWALK_WIDTH_M * 2)} fill="#616962" /><polygon points={corridor(road.lanes * 3.5)} fill={color} /><polyline points={centerLine} fill="none" stroke="#d3d0b8" strokeWidth={road.lanes > 2 ? 0.9 : 0.55} strokeDasharray={blocked || condition?.closed ? '8 7' : '12 10'} /></g> })}
    {layers.water && water?.pipelines.map((pipe) => <polyline key={pipe.id} role="button" tabIndex={0} aria-label={`${pipe.name}, ${pipe.operational_status}, ${pipe.flow_m3h} cubic meters per hour`} onClick={() => onSelect('Water pipeline', pipe)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') onSelect('Water pipeline', pipe) }} points={pipe.coordinates.map(([x, y]) => `${x},${y}`).join(' ')} fill="none" stroke={pipe.operational_status === 'normal' ? '#56c9bd' : pipe.operational_status === 'leaking' || pipe.operational_status === 'failed' ? '#e4a56c' : '#72847e'} strokeWidth="3" strokeDasharray={pipe.operational_status === 'isolated' || pipe.operational_status === 'failed' ? '7 5' : undefined} />)}
    {layers.flood && disaster?.flood_zones.map((zone) => <circle key={zone.id} role="button" tabIndex={0} aria-label={`${zone.severity} flood zone, ${zone.depth_m.toFixed(2)} meter depth`} onClick={() => onSelect('Flood zone', zone)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') onSelect('Flood zone', zone) }} cx={zone.x} cy={zone.y} r={zone.radius_m} fill={severityColor(zone.severity)} fillOpacity=".18" stroke={severityColor(zone.severity)} strokeOpacity=".5" strokeWidth="1" />)}
    {layers.fire && disaster?.incidents.filter((incident) => incident.incident_type === 'fire' && !incident.resolved).map((incident) => <g key={incident.id} role="button" tabIndex={0} aria-label={`${incident.severity} fire hazard, radius ${incident.hazard_radius_m ?? 0} meters`} onClick={() => onSelect('Fire incident', incident)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') onSelect('Fire incident', incident) }} className="cursor-pointer"><circle cx={incident.x} cy={incident.y} r={incident.hazard_radius_m ?? 20} fill={severityColor(incident.severity)} fillOpacity=".1" stroke={severityColor(incident.severity)} strokeDasharray="7 5" strokeWidth="2" /><path d={`M ${incident.x - 7} ${incident.y + 6} Q ${incident.x - 8} ${incident.y - 2} ${incident.x} ${incident.y - 12} Q ${incident.x + 8} ${incident.y - 2} ${incident.x + 7} ${incident.y + 6} Z`} fill="#ed7474" /></g>)}
    {layers.evacuation && disaster?.safe_zones.map((zone) => <g key={zone.id} role="button" tabIndex={0} aria-label={`${zone.name}, ${zone.safety_status}`} onClick={() => onSelect('Safe zone', zone)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') onSelect('Safe zone', zone) }} className="cursor-pointer"><rect x={zone.x - 9} y={zone.y - 9} width="18" height="18" fill={zone.safety_status === 'available' ? '#56c9bd' : '#ed7474'} stroke="#0b0e09" strokeWidth="2" /><text x={zone.x + 11} y={zone.y + 3} fill="#b8d7d0" fontSize="8">{zone.code}</text></g>)}
    {layers.evacuation && disaster?.active_evacuation_routes.map((route) => <polyline key={route.id} role="button" tabIndex={0} aria-label={`Evacuation recommendation, ${route.distance_m} meters`} onClick={() => onSelect('Evacuation route', route)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') onSelect('Evacuation route', route) }} points={route.intersection_ids.map((id) => data.intersections.find((node) => node.id === id)).filter((node): node is Intersection => Boolean(node)).map((node) => `${node.x},${node.y}`).join(' ')} fill="none" stroke="#d1f36a" strokeWidth="4" strokeDasharray="8 6" />)}
    {layers.response && disaster?.emergency_units.filter((unit) => !unit.available && unit.route_intersection_ids.length > 1).map((unit) => <polyline key={`response-route-${unit.id}`} role="button" tabIndex={0} aria-label={`${unit.code} response route, ${unit.status}`} onClick={() => onSelect('Emergency unit', unit)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') onSelect('Emergency unit', unit) }} points={unit.route_intersection_ids.map((id) => data.intersections.find((node) => node.id === id)).filter((node): node is Intersection => Boolean(node)).map((node) => `${node.x},${node.y}`).join(' ')} fill="none" stroke="#7aa8ff" strokeWidth="3" strokeDasharray="5 4" />)}
    {layers.response && disaster?.emergency_units.filter((unit) => !unit.available).map((unit) => <g key={unit.id} role="button" tabIndex={0} aria-label={`${unit.code}, ${unit.status}`} onClick={() => onSelect('Emergency unit', unit)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') onSelect('Emergency unit', unit) }} className="cursor-pointer"><circle cx={unit.x} cy={unit.y} r="7" fill="#7aa8ff" stroke="#d6e4ff" strokeWidth="2" /><text x={unit.x + 9} y={unit.y + 3} fill="#b6caff" fontSize="8">{unit.code}</text></g>)}
    {layers.environment && greenSites.map((site, index) => <g key={`park-${index}`} pointerEvents="none"><circle cx={site.x} cy={site.y} r="13" fill="#426349" fillOpacity=".34" /><circle cx={site.x - 4} cy={site.y - 2} r="2.8" fill="#678667" /><circle cx={site.x + 5} cy={site.y - 3} r="2.8" fill="#678667" /><circle cx={site.x + 1} cy={site.y + 5} r="2.8" fill="#678667" /></g>)}
    {layers.buildings && layout.buildings.map((building) => { const exposed = affectedBuildings.has(building.id); const color = exposed ? '#e27770' : buildingColors[building.category]; const source = data.buildings.find((item) => item.id === building.id) ?? building; const west = building.x - building.footprint_width_m / 2; const north = building.y - building.footprint_depth_m / 2; return <g key={building.id} role="button" tabIndex={0} aria-label={`${building.name}, ${building.category}${exposed ? ', hazard affected' : ''}`} onClick={() => onSelect('Building', source)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') onSelect('Building', source) }} className="cursor-pointer"><rect x={west} y={north} width={building.footprint_width_m} height={building.footprint_depth_m} rx={building.category === 'industrial' ? 1 : 4} fill={color} fillOpacity=".82" stroke={selectedId === building.id ? '#ffffff' : color} strokeWidth={selectedId === building.id ? 3 : 1.4} /><path d={`M ${west + 3} ${north + 6} H ${west + building.footprint_width_m - 3}`} stroke="#edf1dc" strokeOpacity=".56" strokeWidth="2" /><rect x={building.x - 3} y={north + building.footprint_depth_m - 8} width="6" height="8" fill="#28383a" /><text x={building.x} y={building.y + 2} textAnchor="middle" fill="#101713" fontSize="7" fontWeight="600">{building.code}</text><title>{building.name} · visually placed at {building.x.toFixed(0)}, {building.y.toFixed(0)} m; persisted point {source.x}, ${source.y}</title></g> })}
    {layers.intersections && data.intersections.map((node) => <g key={node.id} role="button" tabIndex={0} aria-label={node.name} onClick={() => onSelect('Intersection', node)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') onSelect('Intersection', node) }} className="cursor-pointer"><circle cx={node.x} cy={node.y} r="7" fill="#e4e7dc" stroke="#0b0e09" strokeWidth="2" /></g>)}
    {layers.signals && data.signals.map((node) => { const state = traffic?.signals.find((signal) => signal.intersection_id === node.id)?.state; const color = state === 'red' ? '#ed7474' : state === 'amber' ? '#dfb96b' : state === 'green' ? '#82bea3' : '#d1f36a'; return <g key={node.id} role="button" tabIndex={0} aria-label={`${node.name}, signal ${state ?? 'not simulated'}`} onClick={() => onSelect('Signalized intersection', node)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') onSelect('Signalized intersection', node) }} className="cursor-pointer"><circle cx={node.x} cy={node.y} r="4" fill={color} stroke="#0b0e09" strokeWidth="1.5" /></g> })}
    {layers.utilities && data.utility_assets.map((asset) => { const live = layers.energy ? energy?.assets.find((item) => item.id === asset.id) : undefined; const color = exposedUtilities.has(asset.id) ? '#ed7474' : live?.operational_status === 'failed' || live?.operational_status === 'interrupted' ? '#ed7474' : live?.health === 'overloaded' ? '#dfb96b' : utilityColors[asset.asset_type]; return <g key={asset.id} role="button" tabIndex={0} aria-label={`${asset.name}${exposedUtilities.has(asset.id) ? ', hazard exposed' : live ? `, ${live.health}, ${live.utilization_pct.toFixed(0)} percent load` : ''}`} onClick={() => onSelect('Utility asset', asset)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') onSelect('Utility asset', asset) }} className="cursor-pointer"><rect x={asset.x - 7} y={asset.y - 7} width="14" height="14" rx="2" fill={color} stroke={live && live.health !== 'nominal' || exposedUtilities.has(asset.id) ? color : '#0b0e09'} strokeWidth={live && live.health !== 'nominal' || exposedUtilities.has(asset.id) ? '3' : '2'} /></g> })}
    {layers.sensors && data.sensors.map((sensor) => <g key={sensor.id} role="button" tabIndex={0} aria-label={sensor.name} onClick={() => onSelect('Sensor location', sensor)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') onSelect('Sensor location', sensor) }} className="cursor-pointer"><circle cx={sensor.x} cy={sensor.y} r="3.2" fill="#b8d7a0" stroke="#0b0e09" strokeWidth="1" /></g>)}
    {layers.vehicles && traffic?.vehicles.map((vehicle) => { const road = data.roads.find((item) => item.id === vehicle.current_road_id); const start = road?.coordinates[0]; const end = road?.coordinates[road.coordinates.length - 1]; const direction = road ? (vehicleTravelForward(road, vehicle.route_road_ids, vehicle.destination_intersection_id, data.roads) ? 1 : -1) : 1; const angle = start && end ? Math.atan2((end[1] - start[1]) * direction, (end[0] - start[0]) * direction) * 180 / Math.PI : 0; const fill = vehicle.vehicle_type === 'transit' ? '#49bac0' : vehicle.vehicle_type === 'service' ? '#e9d35b' : '#dce2e5'; return <g key={vehicle.id} role="button" tabIndex={0} aria-label={`${vehicle.vehicle_type} vehicle traveling at ${vehicle.speed_kph} kilometers per hour`} onClick={() => onSelect('Traffic vehicle', vehicle)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') onSelect('Traffic vehicle', vehicle) }} transform={`translate(${vehicle.x} ${vehicle.y}) rotate(${angle})`}><path d="M -7 -4 L 4 -4 L 7 0 L 4 4 L -7 4 Z" fill={fill} stroke="#0b0e09" strokeWidth="1.3" /><rect x="-3" y="-2.6" width="5" height="5.2" rx="1" fill="#243845" /><title>{vehicle.vehicle_type} · {vehicle.speed_kph} km/h</title></g> })}
  </svg>
}

function InventoryChooser({ data, onSelect }: { data: CityMap; onSelect: (kind: string, item: Selectable) => void }) {
  const items: { kind: string; item: Selectable }[] = [
    ...data.buildings.map((item) => ({ kind: 'Building', item })),
    ...data.roads.map((item) => ({ kind: 'Road segment', item })),
    ...data.intersections.map((item) => ({ kind: 'Intersection', item })),
    ...data.utility_assets.map((item) => ({ kind: 'Utility asset', item })),
    ...data.sensors.map((item) => ({ kind: 'Sensor location', item })),
  ]
  return <div className="max-h-[246px] overflow-y-auto p-3" aria-label="City object inventory">
    <div className="mb-2 flex items-center justify-between px-1 text-[9px] font-semibold uppercase tracking-[.14em] text-slate-500"><span>Browse objects</span><span>{items.length}</span></div>
    {items.map(({ kind, item }) => <button key={`${kind}-${item.id}`} onClick={() => onSelect(kind, item)} className="flex w-full items-center gap-2 border-b border-line/60 px-1 py-2 text-left transition-colors hover:bg-white/[.035]"><span className="h-1.5 w-1.5 shrink-0 rounded-full bg-acid/80" /><span className="min-w-0 flex-1 truncate text-[10px] text-slate-300">{'name' in item ? item.name : item.id}</span><span className="font-mono text-[8px] text-slate-600">{'code' in item ? item.code : item.id}</span></button>)}
  </div>
}

function Inspector({ selected, map, traffic, energy, water, disaster, onSelect, onClear }: { selected: Selection | null; map: CityMap; traffic: TrafficSnapshot | null; energy: EnergySnapshot | null; water: WaterSnapshot | null; disaster: DisasterSnapshot | null; onSelect: (kind: string, item: Selectable) => void; onClear: () => void }) {
  if (!selected) return <InventoryChooser data={map} onSelect={onSelect} />
  const item = selected.item
  const fields: [string, string][] = []
  if ('category' in item) fields.push(['Category', titleCase(item.category)], ['Floors', String(item.floors)], ['Footprint', `${item.footprint_width_m} × ${item.footprint_depth_m} m`], ['Map position', `${item.x}, ${item.y} m`])
  else if ('has_traffic_signal' in item) { const state = traffic?.signals.find((signal) => signal.intersection_id === item.id); fields.push(['Node code', item.code], ['Signal installed', item.has_traffic_signal ? 'Yes' : 'No'], ['Simulated state', state?.state ?? 'Not active'], ['Map position', `${item.x}, ${item.y} m`], ['Connected roads', String(map.roads.filter((road) => road.start_intersection_id === item.id || road.end_intersection_id === item.id).length)]) }
  else if ('speed_limit_kph' in item) { const condition = traffic?.roads.find((road) => road.road_id === item.id); fields.push(['Road code', item.code], ['Length', `${item.length_m.toFixed(0)} m`], ['Posted limit', `${item.speed_limit_kph} km/h`], ['Lanes', String(item.lanes)], ['Traffic count', condition ? String(condition.vehicle_count) : 'Not active'], ['Congestion', condition ? `${condition.congestion_pct}% · ${condition.congestion_level}` : 'Not active'], ['Availability', condition?.closed ? 'Closed' : 'Open'], ['From / to', `${map.intersections.find((node) => node.id === item.start_intersection_id)?.code ?? '—'} → ${map.intersections.find((node) => node.id === item.end_intersection_id)?.code ?? '—'}`]) }
  else if ('current_road_id' in item) fields.push(['Vehicle ID', item.id], ['Vehicle type', titleCase(item.vehicle_type)], ['Current road', map.roads.find((road) => road.id === item.current_road_id)?.code ?? '—'], ['Speed', `${item.speed_kph} km/h`], ['Destination', map.intersections.find((node) => node.id === item.destination_intersection_id)?.name ?? '—'], ['Route links', String(item.route_road_ids.length)], ['Map position', `${item.x}, ${item.y} m`])
  else if ('capacity_m3h' in item) fields.push(['Pipeline code', item.code], ['Route', `${item.start_node} → ${item.end_node}`], ['Flow / capacity', `${item.flow_m3h.toFixed(1)} / ${item.capacity_m3h.toFixed(1)} m³/h`], ['Pressure', `${item.pressure_bar.toFixed(2)} bar`], ['Operational status', item.operational_status], ['Leakage', `${item.leakage_pct.toFixed(1)}% · ${item.leakage_m3h.toFixed(2)} m³/h`], ['Affected districts', item.affected_districts.join(', ') || 'None'], ['Flow direction', titleCase(item.flow_direction)])
  else if ('incident_type' in item) fields.push(['Incident type', titleCase(item.incident_type)], ['Status / severity', `${item.status} · ${item.severity}`], ['Impact level', item.impact_level], ['Affected buildings / roads', `${item.affected_building_ids.length} / ${item.affected_road_ids.length}`], ['Affected safe zones', String(item.affected_safe_zone_ids.length)], ['Affected districts', item.affected_districts.join(', ') || 'None'], ['Assigned response units', String(item.assigned_unit_ids.length)], ['Hazard radius', item.hazard_radius_m == null ? 'Not radial' : `${item.hazard_radius_m.toFixed(0)} m`], ['Location', `${item.x.toFixed(1)}, ${item.y.toFixed(1)} m`])
  else if ('depth_m' in item) fields.push(['Flood severity', item.severity], ['Estimated depth', `${item.depth_m.toFixed(3)} m`], ['Illustrative elevation', `${item.elevation_m.toFixed(1)} m`], ['Susceptibility factor', item.susceptibility.toFixed(2)], ['Zone radius', `${item.radius_m.toFixed(0)} m`], ['Location', `${item.x.toFixed(1)}, ${item.y.toFixed(1)} m`])
  else if ('safety_status' in item) fields.push(['Zone code', item.code], ['Safety status', item.safety_status], ['Capacity / occupancy', `${item.occupancy} / ${item.capacity}`], ['Nearest intersection', map.intersections.find((node) => node.id === item.intersection_id)?.code ?? '—'], ['Location', `${item.x.toFixed(1)}, ${item.y.toFixed(1)} m`])
  else if ('rank' in item) fields.push(['Route rank', String(item.rank)], ['Route length', `${item.distance_m.toFixed(0)} m`], ['Estimated travel', `${(item.estimated_travel_time_s / 60).toFixed(1)} min`], ['Road links', String(item.road_ids.length)], ['Route status', item.status ?? 'Recommended'], ['Safety label', item.simulated_recommendation ? 'Simulated recommendation' : '—'])
  else if ('vehicle_type' in item) fields.push(['Unit code / type', `${item.code} · ${titleCase(item.vehicle_type)}`], ['Unit status', item.status], ['Assigned incident', item.assigned_incident_id?.slice(0, 8) ?? 'None'], ['Estimated arrival', item.estimated_arrival_seconds == null ? '—' : `${(item.estimated_arrival_seconds / 60).toFixed(1)} min`], ['Assigned road links', String(item.assigned_route_road_ids.length)], ['Current position', `${item.x.toFixed(1)}, ${item.y.toFixed(1)} m`])
  else if ('asset_type' in item) { const live = energy?.assets.find((asset) => asset.id === item.id); const waterLive = water?.assets.find((asset) => asset.id === item.id); const exposed = disaster?.affected_utilities.find((asset) => asset.id === item.id); fields.push(['Asset type', titleCase(item.asset_type)], ['Recorded status', item.status], ['Hazard exposure', exposed?.hazard_types.join(', ') ?? 'None'], ['Map position', `${item.x}, ${item.y} m`]); if (live) fields.push(['Operational status', live.operational_status], ['Grid health', live.health], ['Load / capacity', `${live.current_load_kw.toFixed(0)} / ${live.capacity_kw.toFixed(0)} kW`], ['Utilization', `${live.utilization_pct.toFixed(1)}%`], ['Voltage', `${live.voltage_kv} kV`], ['Linked sensors', live.sensor_ids.join(', ') || 'None']); if (waterLive) fields.push(['Water operation', waterLive.operational_status], ['Water load / capacity', `${waterLive.current_load.toFixed(1)} / ${waterLive.capacity.toFixed(1)} ${waterLive.asset_type === 'reservoir' ? 'm³' : 'm³/h'}`], ['Water utilization', `${waterLive.utilization_pct.toFixed(1)}%`], ['Linked water sensors', waterLive.sensor_codes.join(', ') || 'None']) }
  else fields.push(['Sensor type', titleCase(item.sensor_type)], ['Provisioning', item.status], ['Map position', `${item.x}, ${item.y} m`])
  const title = 'name' in item ? item.name : 'title' in item ? item.title : 'code' in item ? item.code : `Object ${item.id.slice(0, 8)}`
  const code = 'code' in item ? item.code : item.id
  return <div className="p-4"><div className="flex items-start justify-between gap-2"><div><div className="text-[9px] font-semibold uppercase tracking-[.15em] text-acid">{selected.kind}</div><h3 className="mt-1.5 text-sm font-medium text-white">{title}</h3><div className="mt-1 font-mono text-[9px] text-slate-500">{code}</div></div><button aria-label="Back to object inventory" onClick={onClear} className="p-1 text-slate-500 hover:text-white"><X size={14} /></button></div><dl className="mt-3 divide-y divide-line">{fields.map(([label, value]) => <div key={label} className="flex justify-between gap-2 py-2"><dt className="text-[9px] text-slate-500">{label}</dt><dd className="text-right text-[9px] text-slate-200">{value}</dd></div>)}</dl><p className="mt-2 text-[9px] leading-4 text-slate-600">{selected.kind === 'Traffic vehicle' ? `Live simulated state · ${traffic?.status ?? 'unavailable'}` : selected.kind === 'Emergency unit' ? 'Synthetic emergency fleet position and dispatch route.' : selected.kind === 'Flood zone' || selected.kind === 'Fire incident' || selected.kind === 'Evacuation route' ? 'Synthetic educational hazard or simulated route recommendation; not certified safety information.' : 'Values are city model attributes; operational telemetry is not connected.'}</p></div>
}

function LayerControl({ layers, onChange }: { layers: Layers; onChange: (key: keyof Layers) => void }) {
  const options: [keyof Layers, string][] = [['roads', 'Road network'], ['traffic', 'Congestion and routes'], ['vehicles', 'Moving vehicles'], ['energy', 'Energy asset status'], ['water', 'Water network and status'], ['flood', 'Flood depth and severity'], ['fire', 'Fire incidents and radius'], ['evacuation', 'Safe zones and evacuation'], ['response', 'Emergency units and routes'], ['buildings', 'Buildings'], ['intersections', 'Intersections'], ['signals', 'Traffic signals'], ['utilities', 'Utility assets'], ['sensors', 'Sensor locations'], ['environment', 'Greenery']]
  return <div className="absolute left-3 top-3 z-10 w-52 border border-line bg-[#11140f]/95 p-3 shadow-2xl backdrop-blur-md"><div className="mb-2 flex items-center justify-between text-[9px] font-semibold uppercase tracking-[.14em] text-slate-500"><span>Visible layers</span><Layers3 size={12} /></div><div className="space-y-1">{options.map(([key, label]) => <button key={key} role="switch" aria-checked={layers[key]} onClick={() => onChange(key)} className="flex w-full items-center gap-2 px-1.5 py-1.5 text-left text-[10px] text-slate-300 transition-colors hover:bg-white/[.04]"><span className={`grid h-3.5 w-3.5 place-items-center border ${layers[key] ? 'border-acid bg-acid text-[#11140b]' : 'border-slate-600 text-transparent'}`}><Check size={10} /></span>{label}</button>)}</div></div>
}

function Legend({ data }: { data: CityMap }) {
  return <div className="border-t border-line px-4 py-3"><div className="mb-3 text-[9px] font-semibold uppercase tracking-[.15em] text-slate-500">Map key</div><div className="grid grid-cols-2 gap-x-3 gap-y-2 text-[9px] text-slate-400"><span className="flex items-center gap-2"><i className="h-2 w-2 rounded-sm bg-acid" />Buildings</span><span className="flex items-center gap-2"><i className="h-2 w-2 rounded-sm bg-amber" />Electricity asset</span><span className="flex items-center gap-2"><i className="h-2 w-2 rounded-full bg-teal" />Water asset</span><span className="flex items-center gap-2"><i className="h-2 w-2 rounded-full bg-[#e4e7dc]" />Intersection</span><span className="flex items-center gap-2"><i className="h-2 w-2 rounded-full bg-acid" />Signal · {data.signals.length}</span><span className="flex items-center gap-2"><i className="h-2 w-2 rounded-full bg-[#b8d7a0]" />Sensor · {data.sensors.length}</span></div><p className="mt-3 text-[9px] leading-4 text-slate-600">Traffic colors and vehicle markers show the current simulation; sensors remain modeled locations only.</p></div>
}

export function CityScene({ data, traffic = null, energy = null, water = null, disaster = null, loading, error, onRetry }: { data: CityMap | null; traffic?: TrafficSnapshot | null; energy?: EnergySnapshot | null; water?: WaterSnapshot | null; disaster?: DisasterSnapshot | null; loading: boolean; error: string | null; onRetry: () => void }) {
  const sceneRoot = useRef<HTMLElement>(null)
  const [selected, setSelected] = useState<Selection | null>(null)
  const [can3d] = useState(isWebGLAvailable)
  const [mode, setMode] = useState<'3d' | '2d'>(can3d ? '3d' : '2d')
  const [layers, setLayers] = useState(initialLayers)
  const [layersOpen, setLayersOpen] = useState(false)
  const [viewRevision, setViewRevision] = useState(0)
  const [night, setNight] = useState(false)
  const [quality, setQuality] = useState<'low' | 'medium' | 'high' | 'ultra'>('high')
  const [fullscreen, setFullscreen] = useState(false)
  const spatialLayout = useMemo(() => data ? createCitySpatialLayout(data) : null, [data])
  useEffect(() => {
    const update = () => setFullscreen(document.fullscreenElement === sceneRoot.current)
    document.addEventListener('fullscreenchange', update)
    return () => document.removeEventListener('fullscreenchange', update)
  }, [])
  useEffect(() => {
    if (!import.meta.env.DEV || !spatialLayout) return
    if (spatialLayout.corrections.length) console.warn(`[UrbanTwin] Applied ${spatialLayout.corrections.length} deterministic visual building placement corrections; persisted city records were not modified.`, spatialLayout.corrections)
    if (spatialLayout.collisions.length) console.warn('[UrbanTwin] Spatial layout still has unresolved footprint collisions.', spatialLayout.collisions)
    const pathCollisions = validateVehiclePaths(spatialLayout.buildings, data?.roads ?? [], traffic?.vehicles.map((vehicle) => vehicle.route_road_ids) ?? [])
    if (pathCollisions.length) console.warn('[UrbanTwin] Live traffic routes intersect corrected building footprints.', pathCollisions)
  }, [data, spatialLayout, traffic?.vehicles])
  const onSelect = (kind: string, item: Selectable) => setSelected({ kind, item })

  if (loading) return <div role="status" className="grid min-h-[440px] place-items-center border border-line bg-panel"><div className="flex items-center gap-3 text-xs text-muted"><LoaderCircle size={15} className="animate-spin text-acid" />Loading city map</div></div>
  if (error) return <div className="grid min-h-[440px] place-items-center border border-line bg-panel px-6 text-center"><div><CircleAlert className="mx-auto text-amber" size={21} /><h2 className="mt-3 text-sm font-medium text-white">City map unavailable</h2><p className="mt-2 max-w-md text-xs leading-5 text-muted">{error}</p><button onClick={onRetry} className="mt-4 inline-flex items-center gap-2 border border-line px-3 py-2 text-xs text-slate-200 transition-colors hover:border-acid/40"><RefreshCw size={13} />Retry</button></div></div>
  if (!data || !spatialLayout) return <div className="grid min-h-[440px] place-items-center border border-line bg-panel px-6 text-center text-sm text-muted">No city map data is available for the selected city.</div>

  const toggleLayer = (key: keyof Layers) => setLayers((current) => ({ ...current, [key]: !current[key] }))
  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement === sceneRoot.current) await document.exitFullscreen()
      else await sceneRoot.current?.requestFullscreen()
    } catch { setFullscreen(false) }
  }
  return <section ref={sceneRoot} className="overflow-hidden border border-line bg-panel">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3.5 sm:px-5"><div className="flex items-center gap-3"><span className="grid h-8 w-8 place-items-center border border-acid/20 bg-acid/[.06] text-acid"><Compass size={15} /></span><div><h2 className="text-xs font-medium text-white">{data.city.name} · City model</h2><p className="mt-1 text-[9px] text-slate-500">{data.intersections.length} nodes <span className="mx-1 text-slate-700">/</span> {data.roads.length} road links <span className="mx-1 text-slate-700">/</span> {data.buildings.length} structures</p></div></div>
      <div className="flex items-center gap-2"><StatusTag tone="quiet">{data.city.coordinate_system}</StatusTag><div className="flex items-center border border-line bg-ink p-0.5"><button disabled={!can3d} onClick={() => setMode('3d')} className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[9px] transition-colors ${mode === '3d' ? 'bg-elevated text-acid' : 'text-slate-500 disabled:opacity-40'}`} title={!can3d ? 'WebGL is unavailable; choose 2D view' : undefined}><Box size={12} />3D</button><button onClick={() => setMode('2d')} className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[9px] transition-colors ${mode === '2d' ? 'bg-elevated text-acid' : 'text-slate-500'}`}><Compass size={12} />2D</button></div></div>
    </div>

    <div className="grid xl:grid-cols-[minmax(0,1fr)_292px]">
      <div className="city-viewport relative h-[min(70vh,820px)] min-h-[460px] bg-[#0b0e09] map-grid">
        {layersOpen && <LayerControl layers={layers} onChange={toggleLayer} />}
        <div className="absolute right-3 top-3 z-10 flex flex-wrap justify-end gap-1.5"><button aria-expanded={layersOpen} onClick={() => setLayersOpen((open) => !open)} className={`inline-flex h-8 items-center gap-2 border px-2.5 text-[9px] shadow-lg backdrop-blur transition-colors ${layersOpen ? 'border-acid/40 bg-[#11140f]/95 text-acid' : 'border-line bg-[#11140f]/90 text-slate-300 hover:border-acid/35'}`}><Layers3 size={13} />Layers <ChevronDown size={11} /></button>{mode === '3d' && can3d && <><button aria-label={night ? 'Switch to daytime' : 'Switch to nighttime'} onClick={() => setNight((value) => !value)} className="inline-flex h-8 items-center gap-2 border border-line bg-[#11140f]/90 px-2.5 text-[9px] text-slate-300 shadow-lg hover:border-acid/35">{night ? <Sun size={12} /> : <Moon size={12} />}{night ? 'Day' : 'Night'}</button><label className="flex h-8 items-center gap-1.5 border border-line bg-[#11140f]/90 px-2 text-[9px] text-slate-300">Quality<select aria-label="3D quality" value={quality} onChange={(event) => setQuality(event.target.value as typeof quality)} className="bg-transparent text-slate-200 outline-none"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="ultra">Ultra</option></select></label><button aria-label={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'} onClick={() => void toggleFullscreen()} className="inline-flex h-8 items-center gap-2 border border-line bg-[#11140f]/90 px-2.5 text-[9px] text-slate-300 shadow-lg hover:border-acid/35">{fullscreen ? <Minimize2 size={12} /> : <Maximize2 size={12} />}</button><button onClick={() => setViewRevision((revision) => revision + 1)} className="inline-flex h-8 items-center gap-2 border border-line bg-[#11140f]/90 px-2.5 text-[9px] text-slate-300 shadow-lg backdrop-blur transition-colors hover:border-acid/35"><RotateCcw size={12} />Reset</button></>}</div>
        {mode === '2d' && <button onClick={() => setViewRevision((revision) => revision + 1)} className="absolute right-3 top-12 z-10 inline-flex h-8 items-center gap-2 border border-line bg-[#11140f]/90 px-2.5 text-[9px] text-slate-300 shadow-lg hover:border-acid/35"><RotateCcw size={12} />Reset map</button>}
        {mode === '3d' && can3d ? <CityCanvas key={viewRevision} data={data} layout={spatialLayout} traffic={traffic} energy={energy} water={water} disaster={disaster} layers={layers} onSelect={onSelect} night={night} quality={quality} selection={selected} /> : <CityMap2D key={viewRevision} data={data} layout={spatialLayout} traffic={traffic} energy={energy} water={water} disaster={disaster} layers={layers} selection={selected} onSelect={onSelect} />}
        <div className="pointer-events-none absolute bottom-3 left-3 border border-line/80 bg-ink/90 px-2.5 py-1.5 text-[9px] text-slate-500">{mode === '3d' && can3d ? 'Drag to orbit · scroll to zoom · right drag to pan' : 'Alt + drag to pan · scroll to zoom · select to inspect'}</div>
        <div className="pointer-events-none absolute bottom-3 right-3 border border-line/70 bg-ink/80 px-2 py-1 text-[8px] uppercase tracking-[.12em] text-slate-600">{mode.toUpperCase()} view</div>
      </div>
      <aside className="flex min-h-[340px] flex-col border-t border-line xl:border-l xl:border-t-0"><div className="flex items-center justify-between border-b border-line px-4 py-3"><div className="text-[9px] font-semibold uppercase tracking-[.16em] text-slate-500">City object inspector</div><MousePointer2 size={13} className="text-slate-600" /></div><Inspector selected={selected} map={data} traffic={traffic} energy={energy} water={water} disaster={disaster} onSelect={onSelect} onClear={() => setSelected(null)} /><Legend data={data} /></aside>
    </div>
  </section>
}
