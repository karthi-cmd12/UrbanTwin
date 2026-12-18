import { useEffect, useMemo, useState } from 'react'
import { Activity, AlertTriangle, Check, Droplets, Flame, Pause, Play, RotateCcw, Route, Shield, Square, TrafficCone, Waves, Zap } from 'lucide-react'
import { PageHeading } from '../../components/ui/PageHeading'
import { StatusTag } from '../../components/ui/StatusTag'
import { cityApi, type DisasterIncident, type DisasterSeverity } from '../../lib/cityApi'
import { useCityContext } from '../shared/useCityContext'
import { publishTraffic, useTrafficSnapshot } from '../traffic/useTrafficSnapshot'
import { publishEnergy, useEnergySnapshot } from '../energy/useEnergySnapshot'
import { publishWater, useWaterSnapshot } from '../water/useWaterSnapshot'
import { publishDisaster, useDisasterSnapshot } from '../disasters/useDisasterSnapshot'

type ScenarioId = 'traffic' | 'closure' | 'energy' | 'transformer' | 'leak' | 'pump' | 'flood' | 'fire' | 'evacuation'
const scenarios: { id: ScenarioId; title: string; purpose: string; impact: string; icon: typeof Activity }[] = [
  { id: 'traffic', title: 'Traffic congestion', purpose: 'Stress the city road network with a higher vehicle density.', impact: 'Recalculates vehicle placement and exposes congestion across the current road graph.', icon: TrafficCone },
  { id: 'closure', title: 'Road closure', purpose: 'Model a blocked road and inspect its effect on route availability.', impact: 'Closes one selected road in the traffic simulation until it is reopened.', icon: Route },
  { id: 'energy', title: 'Energy demand surge', purpose: 'Increase modeled city electricity demand.', impact: 'Starts a new demand run and recalculates transformer loading and service balance.', icon: Zap },
  { id: 'transformer', title: 'Transformer failure', purpose: 'Evaluate the grid response when a transformer is unavailable.', impact: 'Marks one selected transformer failed in the energy simulation until restored.', icon: AlertTriangle },
  { id: 'leak', title: 'Water leakage', purpose: 'Model leakage on a selected distribution pipeline.', impact: 'Changes pipeline pressure, loss, and affected service estimates until repaired.', icon: Droplets },
  { id: 'pump', title: 'Water pump failure', purpose: 'Assess water service with a pump asset out of operation.', impact: 'Marks one selected pump unavailable until restored.', icon: Activity },
  { id: 'flood', title: 'Heavy rainfall and flooding', purpose: 'Run the city flood model using the heavy rainfall profile.', impact: 'Calculates synthetic water depth, exposed assets, and emergency access conditions.', icon: Waves },
  { id: 'fire', title: 'Building fire', purpose: 'Start a synthetic fire at a stored city building.', impact: 'Calculates fire spread and nearby road, building, and utility exposure.', icon: Flame },
  { id: 'evacuation', title: 'Emergency evacuation', purpose: 'Plan routes from an intersection to an available safe zone.', impact: 'Returns route alternatives using current hazard and traffic closures; does not dispatch people.', icon: Shield },
]
const severities: DisasterSeverity[] = ['LOW', 'MODERATE', 'HIGH', 'CRITICAL']
const panel = 'border border-line bg-panel p-4 sm:p-5'

export function ScenariosPage() {
  const city = useCityContext()
  const trafficAvailable = city.city?.capabilities?.traffic_simulation.status === 'simulated'
  const energyAvailable = city.city?.capabilities?.energy_simulation.status === 'simulated'
  const waterAvailable = city.city?.capabilities?.water_simulation.status === 'simulated'
  const disasterAvailable = city.city?.capabilities?.disaster_simulation.status === 'simulated'
  const traffic = useTrafficSnapshot(trafficAvailable ? city.cityId || null : null)
  const energy = useEnergySnapshot(energyAvailable ? city.cityId || null : null)
  const water = useWaterSnapshot(waterAvailable ? city.cityId || null : null)
  const disaster = useDisasterSnapshot(disasterAvailable ? city.cityId || null : null)
  const [selectedId, setSelectedId] = useState<ScenarioId>('traffic')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [execution, setExecution] = useState<string | null>(null)
  const [density, setDensity] = useState(0.82)
  const [simulationSpeed, setSimulationSpeed] = useState(1)
  const [demandIntensity, setDemandIntensity] = useState(1.4)
  const [rainfallIntensity, setRainfallIntensity] = useState(120)
  const [rainfallDuration, setRainfallDuration] = useState(2)
  const [fireBuildingId, setFireBuildingId] = useState('')
  const [fireSeverity, setFireSeverity] = useState<DisasterSeverity>('HIGH')
  const [fireDuration, setFireDuration] = useState(30)
  const [leakSeverity, setLeakSeverity] = useState<'low' | 'medium' | 'high'>('high')
  const [algorithm, setAlgorithm] = useState<'astar' | 'dijkstra'>('astar')
  const [originId, setOriginId] = useState('')
  const [safeZoneId, setSafeZoneId] = useState('')
  const [evacuationResult, setEvacuationResult] = useState<Awaited<ReturnType<typeof cityApi.planEvacuation>> | null>(null)

  useEffect(() => {
    setExecution(null); setError(null); setEvacuationResult(null)
    setFireBuildingId(''); setOriginId(''); setSafeZoneId('')
  }, [city.cityId])

  const selected = scenarios.find((item) => item.id === selectedId) ?? scenarios[0]
  const scenarioAvailable = (id: ScenarioId) => id === 'traffic' || id === 'closure' ? trafficAvailable
    : id === 'energy' || id === 'transformer' ? energyAvailable
      : id === 'leak' || id === 'pump' ? waterAvailable : disasterAvailable
  const roads = city.map?.roads ?? []
  const energyAssets = energy.snapshot?.assets ?? []
  const waterPipelines = water.snapshot?.pipelines ?? []
  const waterAssets = water.snapshot?.assets ?? []
  const buildings = city.map?.buildings ?? []
  const availableSafeZones = useMemo(() => disaster.snapshot?.safe_zones.filter((zone) => zone.safety_status === 'available') ?? [], [disaster.snapshot?.safe_zones])
  useEffect(() => { if (!fireBuildingId || !buildings.some((building) => building.id === fireBuildingId)) setFireBuildingId(buildings[0]?.id ?? '') }, [buildings, fireBuildingId])
  useEffect(() => { if (!originId || !(city.map?.intersections ?? []).some((node) => node.id === originId)) setOriginId(city.map?.intersections[0]?.id ?? '') }, [city.map, originId])
  useEffect(() => { if (!availableSafeZones.some((zone) => zone.id === safeZoneId)) setSafeZoneId(availableSafeZones[0]?.id ?? '') }, [availableSafeZones, safeZoneId])

  const confirmRun = (title: string) => window.confirm(`Run “${title}” for ${city.cities.find((item) => item.id === city.cityId)?.name ?? 'this city'}?\n\nThis changes simulated module state only. It does not operate real infrastructure.`)
  const execute = async () => {
    if (!city.cityId || busy) return
    if (!scenarioAvailable(selectedId)) { setError(`This scenario is unavailable for ${city.city?.name ?? 'the selected city'}.`); return }
    const cityId = city.cityId
    setError(null); setExecution(null); setEvacuationResult(null)
    if (selectedId !== 'evacuation' && !confirmRun(selected.title)) return
    setBusy(true)
    try {
      if (selectedId === 'traffic') {
        if (traffic.snapshot?.status !== 'stopped') throw new Error('Traffic simulation is already active. Use its controls to pause, resume, or stop it.')
        const response = await cityApi.startTraffic(cityId, density, simulationSpeed)
        publishTraffic(cityId, response)
        setExecution(`Backend started traffic simulation · ${response.total_vehicles} vehicles · ${response.congestion_pct.toFixed(1)}% congestion.`)
      } else if (selectedId === 'closure') {
        const road = roads[0]
        const targetRoadId = selectedRoadId
        if (!targetRoadId) throw new Error('No road is available in the selected city.')
        if (traffic.snapshot?.closed_road_ids.includes(targetRoadId)) throw new Error('The selected road is already closed.')
        const response = await cityApi.closeRoad(cityId, targetRoadId)
        publishTraffic(cityId, response.snapshot)
        setExecution(`Backend closed ${road?.id === targetRoadId ? road.code : 'the selected road'} · ${response.reroutes.length} vehicle reroutes recorded.`)
      } else if (selectedId === 'energy') {
        if (energy.snapshot?.status !== 'stopped') throw new Error('Energy simulation is already active. Use its controls to pause, resume, or stop it.')
        const response = await cityApi.startEnergy(cityId, demandIntensity, simulationSpeed)
        publishEnergy(cityId, response)
        setExecution(`Backend started energy run · ${response.demand_kw.toFixed(1)} kW demand · ${response.utilization_pct.toFixed(1)}% utilization.`)
      } else if (selectedId === 'transformer') {
        const asset = energy.snapshot?.assets.find((item) => item.id === transformerId)
        if (!asset) throw new Error('Select a transformer from the live energy assets.')
        if (asset.operational_status !== 'operational') throw new Error('The selected transformer is already unavailable.')
        const response = await cityApi.failEnergyAsset(cityId, asset.id)
        publishEnergy(cityId, response.snapshot)
        setExecution(`Backend confirmed ${asset.code} failure · ${response.impact.unserved_demand_kw.toFixed(1)} kW unserved demand.`)
      } else if (selectedId === 'leak') {
        const pipe = water.snapshot?.pipelines.find((item) => item.id === pipelineId)
        if (!pipe) throw new Error('Select a pipeline from the live water network.')
        if (pipe.operational_status === 'leaking' || pipe.operational_status === 'failed') throw new Error('The selected pipeline already has an active leak or failure.')
        const response = await cityApi.waterLeak(cityId, pipe.id, leakSeverity)
        publishWater(cityId, response.snapshot)
        setExecution(response.alert ? `Backend detected ${response.alert.severity} leakage · ${response.alert.leakage_m3h.toFixed(1)} m³/h loss.` : 'Backend applied the leak; no alert crossed its current detection threshold.')
      } else if (selectedId === 'pump') {
        const pump = water.snapshot?.assets.find((item) => item.id === pumpId)
        if (!pump) throw new Error('Select a pump from the live water assets.')
        if (pump.operational_status === 'failed') throw new Error('The selected pump has already failed.')
        const response = await cityApi.failWaterAsset(cityId, pump.id)
        publishWater(cityId, response.snapshot)
        setExecution(`Backend confirmed ${pump.code} failure · ${response.impact.unserved_demand_m3h.toFixed(1)} m³/h unserved demand.`)
      } else if (selectedId === 'flood') {
        if (disaster.snapshot?.status !== 'stopped') throw new Error('Disaster simulation is already active. Use its controls to pause, resume, or stop it.')
        const response = await cityApi.startDisasters(cityId, { scenario: 'heavy', rainfall_intensity_mm_h: rainfallIntensity, rainfall_duration_h: rainfallDuration, simulation_speed: simulationSpeed })
        publishDisaster(cityId, response)
        setExecution(`Backend started heavy-rainfall simulation · ${response.rainfall_intensity_mm_h} mm/h · ${response.rainfall_duration_h} h.`)
      } else if (selectedId === 'fire') {
        if (!fireBuildingId) throw new Error('Select a stored city building before starting a fire scenario.')
        if (!Number.isFinite(fireDuration) || fireDuration < 1 || fireDuration > 240) throw new Error('Fire duration must be between 1 and 240 minutes.')
        const existing = disaster.snapshot?.incidents.find((incident) => incident.incident_type === 'fire' && incident.related_building_id === fireBuildingId && !incident.resolved)
        if (existing) throw new Error('An active fire scenario already exists at the selected building.')
        const response = await cityApi.createFire(cityId, { building_id: fireBuildingId, severity: fireSeverity, duration_minutes: fireDuration })
        publishDisaster(cityId, response.snapshot)
        setExecution(`Backend created ${response.incident.severity.toLowerCase()} fire incident · ${response.incident.affected_building_ids.length} buildings currently affected.`)
      } else {
        if (!originId || !safeZoneId) throw new Error('Select an origin and an available safe zone.')
        const response = await cityApi.planEvacuation(cityId, { origin_intersection_id: originId, safe_zone_id: safeZoneId, algorithm })
        setEvacuationResult(response)
        await disaster.refresh()
        setExecution(response.status === 'routes_available' ? `Backend returned ${response.routes.length} evacuation route recommendation(s).` : 'Backend found no safe route for the selected origin and destination.')
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Scenario request failed.')
    } finally { setBusy(false) }
  }

  const [selectedRoadId, setSelectedRoadId] = useState('')
  const [transformerId, setTransformerId] = useState('')
  const [pipelineId, setPipelineId] = useState('')
  const [pumpId, setPumpId] = useState('')
  useEffect(() => { if (!selectedRoadId || !roads.some((road) => road.id === selectedRoadId)) setSelectedRoadId(roads[0]?.id ?? '') }, [roads, selectedRoadId])
  useEffect(() => { const transformers = energyAssets.filter((asset) => asset.asset_type === 'transformer'); if (!transformers.some((asset) => asset.id === transformerId)) setTransformerId(transformers[0]?.id ?? '') }, [energyAssets, transformerId])
  useEffect(() => { if (!waterPipelines.some((pipe) => pipe.id === pipelineId)) setPipelineId(waterPipelines.find((pipe) => pipe.operational_status === 'normal')?.id ?? waterPipelines[0]?.id ?? '') }, [waterPipelines, pipelineId])
  useEffect(() => { const pumps = waterAssets.filter((asset) => asset.asset_type === 'pump_station'); if (!pumps.some((asset) => asset.id === pumpId)) setPumpId(pumps[0]?.id ?? '') }, [waterAssets, pumpId])

  const currentStatus = selectedId === 'traffic' ? traffic.snapshot?.status : selectedId === 'energy' ? energy.snapshot?.status : selectedId === 'flood' ? disaster.snapshot?.status : selectedId === 'closure' ? (traffic.snapshot?.closed_road_ids.includes(selectedRoadId) ? 'closed' : 'open') : selectedId === 'transformer' ? energy.snapshot?.assets.find((asset) => asset.id === transformerId)?.operational_status : selectedId === 'pump' ? water.snapshot?.assets.find((asset) => asset.id === pumpId)?.operational_status : selectedId === 'leak' ? water.snapshot?.pipelines.find((pipe) => pipe.id === pipelineId)?.operational_status : selectedId === 'fire' ? disaster.snapshot?.incidents.find((item) => item.incident_type === 'fire' && item.related_building_id === fireBuildingId && !item.resolved)?.status ?? 'no active fire' : 'ready'
  const scenarioAlreadyActive = scenarioAvailable(selectedId) && (selectedId === 'traffic' ? traffic.snapshot?.status !== 'stopped' : selectedId === 'energy' ? energy.snapshot?.status !== 'stopped' : selectedId === 'flood' ? disaster.snapshot?.status !== 'stopped' : selectedId === 'closure' ? Boolean(traffic.snapshot?.closed_road_ids.includes(selectedRoadId)) : selectedId === 'transformer' ? energy.snapshot?.assets.find((asset) => asset.id === transformerId)?.operational_status !== 'operational' : selectedId === 'pump' ? water.snapshot?.assets.find((asset) => asset.id === pumpId)?.operational_status === 'failed' : selectedId === 'leak' ? ['leaking', 'failed'].includes(water.snapshot?.pipelines.find((pipe) => pipe.id === pipelineId)?.operational_status ?? '') : selectedId === 'fire' ? Boolean(disaster.snapshot?.incidents.some((item) => item.incident_type === 'fire' && item.related_building_id === fireBuildingId && !item.resolved)) : false)

  const moduleError = [traffic.error, energy.error, water.error, disaster.error].filter(Boolean)
  if (city.loading && !city.map) return <div role="status" className={`${panel} text-xs text-slate-400`}>Loading scenario targets and live module state…</div>
  if (city.error) return <div role="alert" className={`${panel} flex flex-wrap items-center justify-between gap-3 text-xs text-amber`}>{city.error}<button onClick={city.retry} className="button-secondary">Retry</button></div>

  return <div className="space-y-6">
    <PageHeading eyebrow="Planning workspace · API-backed runs" title="Scenario manager" description="Run controlled scenarios against the existing city simulation engines. Actions affect simulated module state only; results are shown after the backend confirms them." action={<div className="flex items-center gap-2"><StatusTag tone="amber">Simulation only</StatusTag><select aria-label="Select scenario city" className="field" value={city.cityId} onChange={(event) => { setExecution(null); setError(null); city.setCityId(event.target.value) }}>{city.cities.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>} />
    {moduleError.length > 0 && <div role="alert" className="border border-amber/20 bg-amber/[.04] p-3 text-[10px] text-amber">Some module snapshots are unavailable: {[traffic.error && 'traffic', energy.error && 'energy', water.error && 'water', disaster.error && 'disaster'].filter(Boolean).join(', ')}. Scenario requests will report backend errors directly.</div>}
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{scenarios.map((scenario) => { const Icon = scenario.icon; const available = scenarioAvailable(scenario.id); return <button key={scenario.id} disabled={!available} onClick={() => { setSelectedId(scenario.id); setExecution(null); setError(null); setEvacuationResult(null) }} title={available ? scenario.impact : 'Required simulation capability is unavailable for this city.'} className={`border p-4 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${selectedId === scenario.id ? 'border-acid/40 bg-acid/[.035]' : 'border-line bg-panel hover:border-line/80'}`}><div className="flex items-center justify-between"><span className="grid h-8 w-8 place-items-center border border-line text-teal"><Icon size={14} /></span><span className="text-[8px] uppercase tracking-wider text-slate-600">{available ? scenario.id === 'evacuation' ? 'Planning' : 'Simulation' : 'Unavailable'}</span></div><h2 className="mt-3 text-[11px] font-medium text-slate-200">{scenario.title}</h2><p className="mt-1 text-[9px] leading-4 text-slate-500">{scenario.purpose}</p><p className="mt-2 text-[9px] leading-4 text-slate-600">Expected impact: {scenario.impact}</p></button> })}</section>

    <section className="grid gap-4 xl:grid-cols-[.85fr_1.15fr]"><article className={panel}><div className="flex items-start justify-between gap-3"><div><div className="text-[9px] font-semibold uppercase tracking-[.16em] text-slate-500">Scenario configuration</div><h2 className="mt-1 text-sm font-medium text-white">{selected.title}</h2></div><StatusTag tone={currentStatus === 'running' || currentStatus === 'closed' || currentStatus === 'failed' || currentStatus === 'leaking' ? 'amber' : 'quiet'}>{currentStatus ?? 'Loading live state'}</StatusTag></div><p className="mt-2 text-[10px] leading-5 text-slate-500">{selected.impact} Confirmations are shown before state-changing scenarios.</p>
      <div className="mt-4 space-y-3">{selectedId === 'traffic' && <><Range label="Vehicle density" value={density} min={0.1} max={1} step={0.05} onChange={setDensity} /><Range label="Simulation speed" value={simulationSpeed} min={0.25} max={8} step={0.25} onChange={setSimulationSpeed} /></>}
        {selectedId === 'closure' && <Select label="Road segment" value={selectedRoadId} onChange={setSelectedRoadId} options={roads.map((road) => [road.id, `${road.code} · ${road.name}`])} />}
        {selectedId === 'energy' && <><Range label="Demand intensity" value={demandIntensity} min={0.2} max={2} step={0.05} onChange={setDemandIntensity} /><Range label="Simulation speed" value={simulationSpeed} min={0.25} max={8} step={0.25} onChange={setSimulationSpeed} /></>}
        {selectedId === 'transformer' && <Select label="Transformer" value={transformerId} onChange={setTransformerId} options={energyAssets.filter((asset) => asset.asset_type === 'transformer').map((asset) => [asset.id, `${asset.code} · ${asset.name} (${asset.operational_status})`])} />}
        {selectedId === 'leak' && <><Select label="Pipeline" value={pipelineId} onChange={setPipelineId} options={waterPipelines.map((pipe) => [pipe.id, `${pipe.code} · ${pipe.name} (${pipe.operational_status})`])} /><Select label="Leak severity" value={leakSeverity} onChange={(value) => setLeakSeverity(value as typeof leakSeverity)} options={['low', 'medium', 'high'].map((value) => [value, value])} /></>}
        {selectedId === 'pump' && <Select label="Pump station" value={pumpId} onChange={setPumpId} options={waterAssets.filter((asset) => asset.asset_type === 'pump_station').map((asset) => [asset.id, `${asset.code} · ${asset.name} (${asset.operational_status})`])} />}
        {selectedId === 'flood' && <><Range label="Rainfall intensity (mm/h)" value={rainfallIntensity} min={0} max={200} step={1} onChange={setRainfallIntensity} /><Range label="Rainfall duration (hours)" value={rainfallDuration} min={0.1} max={24} step={0.1} onChange={setRainfallDuration} /><Range label="Simulation speed" value={simulationSpeed} min={0.25} max={8} step={0.25} onChange={setSimulationSpeed} /></>}
        {selectedId === 'fire' && <><Select label="Existing building" value={fireBuildingId} onChange={setFireBuildingId} options={buildings.map((building) => [building.id, `${building.code} · ${building.name}`])} /><Select label="Initial severity" value={fireSeverity} onChange={(value) => setFireSeverity(value as DisasterSeverity)} options={severities.map((value) => [value, value])} /><Range label="Duration (minutes)" value={fireDuration} min={1} max={240} step={1} onChange={setFireDuration} /></>}
        {selectedId === 'evacuation' && <><Select label="Origin intersection" value={originId} onChange={setOriginId} options={(city.map?.intersections ?? []).map((node) => [node.id, `${node.code} · ${node.name}`])} /><Select label="Available safe zone" value={safeZoneId} onChange={setSafeZoneId} options={availableSafeZones.map((zone) => [zone.id, `${zone.code} · ${zone.name}`])} /><Select label="Routing algorithm" value={algorithm} onChange={(value) => setAlgorithm(value as typeof algorithm)} options={[["astar", "A*"], ["dijkstra", "Dijkstra"]]} /></>}
      </div>
      <div className="mt-5 flex flex-wrap gap-2"><button disabled={busy || !city.cityId || !scenarioAvailable(selectedId) || scenarioAlreadyActive} onClick={() => void execute()} className="button-primary"><Play size={13} />{!scenarioAvailable(selectedId) ? 'Capability unavailable' : busy ? 'Waiting for backend…' : selectedId === 'evacuation' ? 'Plan evacuation route' : scenarioAlreadyActive ? 'Scenario already active' : 'Run scenario'}</button>{selectedId === 'closure' && traffic.snapshot?.closed_road_ids.includes(selectedRoadId) && <button disabled={busy} onClick={() => void restoreRoad()} className="button-secondary"><RotateCcw size={13} />Reopen road</button>}{selectedId === 'transformer' && energy.snapshot?.assets.find((asset) => asset.id === transformerId)?.operational_status === 'failed' && <button disabled={busy} onClick={() => void restoreTransformer()} className="button-secondary"><RotateCcw size={13} />Restore transformer</button>}{selectedId === 'pump' && water.snapshot?.assets.find((asset) => asset.id === pumpId)?.operational_status === 'failed' && <button disabled={busy} onClick={() => void restorePump()} className="button-secondary"><RotateCcw size={13} />Restore pump</button>}{selectedId === 'leak' && water.snapshot?.pipelines.find((pipe) => pipe.id === pipelineId)?.operational_status !== 'normal' && <button disabled={busy} onClick={() => void repairPipeline()} className="button-secondary"><RotateCcw size={13} />Repair pipeline</button>}{selectedId === 'fire' && <FireResolveControl cityId={city.cityId} snapshot={disaster.snapshot} buildingId={fireBuildingId} busy={busy} onBusy={setBusy} onError={setError} onSuccess={(snapshot, incident) => { publishDisaster(city.cityId, snapshot); setExecution(`Backend marked fire incident ${incident.id.slice(0, 8)} resolved.`) }} />}{['traffic', 'energy', 'flood', 'leak', 'pump'].includes(selectedId) && <RuntimeControls module={selectedId === 'leak' || selectedId === 'pump' ? 'water' : selectedId as 'traffic' | 'energy' | 'flood'} status={currentStatus === 'running' || currentStatus === 'paused' ? currentStatus : selectedId === 'leak' || selectedId === 'pump' ? water.snapshot?.status : currentStatus} busy={busy} onAction={(action) => void runtimeAction(action)} />}</div>
      {error && <div role="alert" className="mt-3 border border-amber/20 bg-amber/[.04] p-3 text-[10px] text-amber">{error}</div>}{execution && <div role="status" className="mt-3 border border-teal/20 bg-teal/[.035] p-3 text-[10px] leading-5 text-teal"><Check size={12} className="mr-1 inline" />{execution}</div>}
      {evacuationResult && <div className="mt-3 border border-line p-3"><div className="text-[10px] text-slate-200">{evacuationResult.status === 'routes_available' ? `${evacuationResult.routes.length} route(s) returned` : 'No safe route available'}</div><p className="mt-1 text-[9px] leading-4 text-slate-500">{evacuationResult.message}</p>{evacuationResult.routes.map((route) => <div key={route.id} className="mt-2 text-[9px] text-slate-400">Route {route.rank} · {route.distance_m.toFixed(0)} m · {(route.estimated_travel_time_s / 60).toFixed(1)} min · {route.intersection_ids.map((id) => city.map?.intersections.find((node) => node.id === id)?.code ?? id.slice(0, 8)).join(' → ')}</div>)}</div>}
    </article>

    <article className={panel}><div className="flex items-start justify-between gap-3"><div><div className="text-[9px] font-semibold uppercase tracking-[.16em] text-slate-500">Confirmed execution result</div><h2 className="mt-1 text-sm font-medium text-white">Live module state after the last action</h2></div><StatusTag tone="quiet">Backend snapshots</StatusTag></div><div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{selectedId === 'traffic' || selectedId === 'closure' ? <Result label="Traffic" value={traffic.snapshot ? `${traffic.snapshot.status} · ${traffic.snapshot.congestion_pct.toFixed(1)}% congestion · ${traffic.snapshot.total_vehicles} vehicles` : traffic.error ?? 'No traffic response'} /> : null}{selectedId === 'energy' || selectedId === 'transformer' ? <Result label="Energy" value={energy.snapshot ? `${energy.snapshot.status} · ${energy.snapshot.demand_kw.toFixed(1)} kW demand · ${energy.snapshot.distribution_status}` : energy.error ?? 'No energy response'} /> : null}{selectedId === 'leak' || selectedId === 'pump' ? <Result label="Water" value={water.snapshot ? `${water.snapshot.distribution_status} · ${water.snapshot.unserved_m3h.toFixed(1)} m³/h unserved · ${water.snapshot.water_loss_pct.toFixed(1)}% loss` : water.error ?? 'No water response'} /> : null}{selectedId === 'flood' || selectedId === 'fire' || selectedId === 'evacuation' ? <Result label="Disaster response" value={disaster.snapshot ? `${disaster.snapshot.status} · ${disaster.snapshot.active_incidents} active · ${disaster.snapshot.affected_road_count} roads affected · ${disaster.snapshot.available_units} units available` : disaster.error ?? 'No disaster response'} /> : null}</div></article></section>
    <p className="text-[9px] leading-5 text-slate-600">Scenarios call existing city APIs and affect process-local simulation state. They do not operate real infrastructure, and results are not persisted as a scenario archive. Traffic/energy/water start actions create new simulation runs; asset failures and road closures remain until their matching restore action.</p>
  </div>

  async function restoreRoad() { if (!city.cityId || !selectedRoadId || !confirmRun('Reopen road')) return; await withBusy(async () => { const response = await cityApi.reopenRoad(city.cityId, selectedRoadId); publishTraffic(city.cityId, response); setExecution('Backend reopened the selected road.') }) }
  async function restoreTransformer() { if (!city.cityId || !transformerId || !confirmRun('Restore transformer')) return; await withBusy(async () => { const response = await cityApi.restoreEnergyAsset(city.cityId, transformerId); publishEnergy(city.cityId, response); setExecution('Backend restored the selected transformer.') }) }
  async function restorePump() { if (!city.cityId || !pumpId || !confirmRun('Restore water pump')) return; await withBusy(async () => { const response = await cityApi.restoreWaterAsset(city.cityId, pumpId); publishWater(city.cityId, response); setExecution('Backend restored the selected pump.') }) }
  async function repairPipeline() { if (!city.cityId || !pipelineId || !confirmRun('Repair pipeline')) return; await withBusy(async () => { const response = await cityApi.repairWaterPipeline(city.cityId, pipelineId); publishWater(city.cityId, response.snapshot); setExecution(response.recovery_status) }) }
  async function runtimeAction(action: 'pause' | 'resume' | 'stop') {
    if (!city.cityId) return
    await withBusy(async () => {
      if (selectedId === 'traffic') { const response = await cityApi.trafficAction(city.cityId, action); publishTraffic(city.cityId, response); setExecution(`Backend confirmed traffic simulation ${action}.`) }
      else if (selectedId === 'energy') { const response = await cityApi.energyAction(city.cityId, action); publishEnergy(city.cityId, response); setExecution(`Backend confirmed energy simulation ${action}.`) }
      else if (selectedId === 'leak' || selectedId === 'pump') { const response = await cityApi.waterAction(city.cityId, action); publishWater(city.cityId, response); setExecution(`Backend confirmed water simulation ${action}.`) }
      else { const response = await cityApi.disasterAction(city.cityId, action); publishDisaster(city.cityId, response); setExecution(`Backend confirmed disaster simulation ${action}.`) }
    })
  }
  async function withBusy(operation: () => Promise<void>) { setBusy(true); setError(null); setExecution(null); try { await operation() } catch (reason) { setError(reason instanceof Error ? reason.message : 'Scenario action failed.') } finally { setBusy(false) } }
}

function FireResolveControl({ cityId, snapshot, buildingId, busy, onBusy, onError, onSuccess }: { cityId: string; snapshot: ReturnType<typeof useDisasterSnapshot>['snapshot']; buildingId: string; busy: boolean; onBusy: (value: boolean) => void; onError: (value: string | null) => void; onSuccess: (snapshot: NonNullable<ReturnType<typeof useDisasterSnapshot>['snapshot']>, incident: DisasterIncident) => void }) {
  const incident = snapshot?.incidents.find((item) => item.incident_type === 'fire' && item.related_building_id === buildingId && !item.resolved)
  if (!incident) return null
  return <button disabled={busy} onClick={() => { if (!window.confirm('Resolve this simulated fire incident?')) return; onBusy(true); onError(null); void cityApi.updateIncident(cityId, incident.id, 'RESOLVED').then((response) => onSuccess(response.snapshot, response.incident)).catch((reason: unknown) => onError(reason instanceof Error ? reason.message : 'Fire incident could not be resolved.')).finally(() => onBusy(false)) }} className="button-secondary"><RotateCcw size={13} />Resolve fire</button>
}
function RuntimeControls({ module, status, busy, onAction }: { module: 'traffic' | 'energy' | 'water' | 'flood'; status: string | undefined; busy: boolean; onAction: (action: 'pause' | 'resume' | 'stop') => void }) { if (status !== 'running' && status !== 'paused') return null; const pauseResume = status === 'running' ? 'pause' : 'resume'; const Icon = status === 'running' ? Pause : Play; return <><button disabled={busy} onClick={() => onAction(pauseResume)} className="button-secondary"><Icon size={13} />{pauseResume}</button><button disabled={busy} onClick={() => { if (window.confirm(`Stop the ${module} simulation? Current simulated state will be retained.`)) onAction('stop') }} className="button-secondary"><Square size={12} />Stop</button></> }
function Range({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (value: number) => void }) { return <label className="block text-[10px] text-slate-400">{label}<span className="float-right text-slate-200">{value.toFixed(step < 1 ? 2 : 0)}</span><input className="mt-2 w-full accent-acid" type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} /></label> }
function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: [string, string][] }) { return <label className="block text-[10px] text-slate-400">{label}<select className="field mt-2 w-full" value={value} onChange={(event) => onChange(event.target.value)} disabled={!options.length}>{options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label> }
function Result({ label, value }: { label: string; value: string }) { return <div className="border border-line p-3"><div className="text-[9px] uppercase tracking-wider text-slate-600">{label}</div><div className="mt-2 text-[10px] leading-5 text-slate-300">{value}</div></div> }
