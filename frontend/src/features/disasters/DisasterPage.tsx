import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Activity, AlertTriangle, ArrowRight, CircleAlert, Flame, LocateFixed, Pause, Play, Route, Shield, Siren, Square, Truck, Waves } from 'lucide-react'
import { Link } from 'react-router-dom'
import { PageHeading } from '../../components/ui/PageHeading'
import { StatusTag } from '../../components/ui/StatusTag'
import { MetricDisplay } from '../../components/ui/MetricDisplay'
import { cityApi, type CityMap, type DisasterIncident, type DisasterSeverity, type DisasterSnapshot, type DisasterStatus, type EvacuationResult } from '../../lib/cityApi'
import { publishDisaster, useDisasterSnapshot } from './useDisasterSnapshot'
import { useSelectedCity } from '../shared/SelectedCityContext'
import { CapabilityUnavailable } from '../shared/CapabilityUnavailable'

const card = 'border border-line bg-panel p-4 sm:p-5'
const number = (value: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value)
const severities: DisasterSeverity[] = ['LOW', 'MODERATE', 'HIGH', 'CRITICAL']
const statuses: DisasterStatus[] = ['DETECTED', 'ACTIVE', 'RESPONDING', 'CONTAINED', 'RESOLVED']

export function DisasterPage() {
  const { cityId, city: selectedCity } = useSelectedCity()
  const available = selectedCity?.capabilities?.disaster_simulation.status === 'simulated'
  const [city, setCity] = useState<CityMap | null>(null)
  const [cityLoading, setCityLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [settingsDirty, setSettingsDirty] = useState(false)
  const initializedSettingsCity = useRef<string | null>(null)
  const [scenario, setScenario] = useState<'light' | 'moderate' | 'heavy' | 'extreme'>('heavy')
  const [rainfall, setRainfall] = useState(80)
  const [duration, setDuration] = useState(3)
  const [speed, setSpeed] = useState(1)
  const [fireBuildingId, setFireBuildingId] = useState('')
  const [fireSeverity, setFireSeverity] = useState<DisasterSeverity>('MODERATE')
  const [fireDuration, setFireDuration] = useState(30)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [typeFilter, setTypeFilter] = useState('all')
  const [severityFilter, setSeverityFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [originId, setOriginId] = useState('')
  const [safeZoneId, setSafeZoneId] = useState('')
  const [algorithm, setAlgorithm] = useState<'astar' | 'dijkstra'>('astar')
  const [routeResult, setRouteResult] = useState<EvacuationResult | null>(null)
  const [selectedUnitIds, setSelectedUnitIds] = useState<string[]>([])
  const [utilityType, setUtilityType] = useState<'power' | 'water' | 'infrastructure'>('infrastructure')
  const [utilitySeverity, setUtilitySeverity] = useState<DisasterSeverity>('HIGH')
  const { snapshot, error: snapshotError, loading, refresh } = useDisasterSnapshot(available ? cityId : null)

  useEffect(() => {
    const controller = new AbortController()
    setCity(null); setLoadError(null); setActionError(null); setRouteResult(null); setSelectedId(null)
    if (!cityId || !available) { setCityLoading(false); return () => controller.abort() }
    setCityLoading(true)
    cityApi.map(cityId, controller.signal).then((result) => {
      if (!controller.signal.aborted && result) {
        setCity(result)
        setFireBuildingId(result.buildings[0]?.id ?? '')
        setOriginId(result.intersections[0]?.id ?? '')
      }
    }).catch((reason: unknown) => { if (!controller.signal.aborted) setLoadError(reason instanceof Error ? reason.message : 'City disaster data could not be loaded.') })
      .finally(() => { if (!controller.signal.aborted) setCityLoading(false) })
    return () => controller.abort()
  }, [cityId, available])

  useEffect(() => {
    if (!available || !snapshot || initializedSettingsCity.current === snapshot.city_id) return
    initializedSettingsCity.current = snapshot.city_id
    setScenario(snapshot.scenario)
    setRainfall(snapshot.rainfall_intensity_mm_h)
    setDuration(snapshot.rainfall_duration_h)
    setSpeed(snapshot.simulation_speed)
    setSettingsDirty(false)
  }, [available, snapshot])

  useEffect(() => {
    if (!available || !cityId || !snapshot || snapshot.status === 'stopped' || !settingsDirty) return
    const timer = window.setTimeout(() => cityApi.configureDisasters(cityId, { simulation_speed: speed, scenario, rainfall_intensity_mm_h: rainfall, rainfall_duration_h: duration }).then((next) => { publishDisaster(cityId, next); setSettingsDirty(false) }).catch((reason: unknown) => setActionError(reason instanceof Error ? reason.message : 'Simulation settings could not be applied.')), 350)
    return () => window.clearTimeout(timer)
  }, [available, cityId, snapshot?.status, speed, scenario, rainfall, duration, settingsDirty])

  const run = async (operation: () => Promise<DisasterSnapshot>) => {
    if (!available || !cityId) return
    setBusy(true); setActionError(null)
    try { publishDisaster(cityId, await operation()) }
    catch (reason) { setActionError(reason instanceof Error ? reason.message : 'Disaster operation failed.') }
    finally { setBusy(false) }
  }
  const act = (action: 'pause' | 'resume' | 'stop') => cityId && run(() => cityApi.disasterAction(cityId, action))
  const startSimulation = () => {
    if (!cityId) return
    setSettingsDirty(false)
    void run(() => cityApi.startDisasters(cityId, { scenario, simulation_speed: speed, rainfall_intensity_mm_h: rainfall, rainfall_duration_h: duration }))
  }
  const createFlood = async () => {
    if (!cityId) return
    setBusy(true); setActionError(null)
    try { await cityApi.configureDisasters(cityId, { simulation_speed: speed }); const result = await cityApi.createFlood(cityId, { scenario, rainfall_intensity_mm_h: rainfall, rainfall_duration_h: duration }); publishDisaster(cityId, result.snapshot); setSelectedId(result.incident.id); setSettingsDirty(false) }
    catch (reason) { setActionError(reason instanceof Error ? reason.message : 'Flood scenario could not be created.') }
    finally { setBusy(false) }
  }
  const createFire = async () => {
    if (!cityId || !fireBuildingId) return
    if (!Number.isFinite(fireDuration) || fireDuration < 1 || fireDuration > 240) { setActionError('Fire duration must be between 1 and 240 minutes.'); return }
    setBusy(true); setActionError(null)
    try { await cityApi.configureDisasters(cityId, { simulation_speed: speed }); const result = await cityApi.createFire(cityId, { building_id: fireBuildingId, severity: fireSeverity, duration_minutes: fireDuration }); publishDisaster(cityId, result.snapshot); setSelectedId(result.incident.id); setSettingsDirty(false) }
    catch (reason) { setActionError(reason instanceof Error ? reason.message : 'Fire incident could not be created.') }
    finally { setBusy(false) }
  }
  const createUtilityIncident = async () => {
    if (!cityId || !city) return
    const asset = city.utility_assets.find((item) => utilityType === 'power' ? ['substation', 'transformer'].includes(item.asset_type) : utilityType === 'water' ? ['water_treatment', 'reservoir', 'pump_station'].includes(item.asset_type) : true)
    if (!asset) { setActionError('No matching utility asset exists in the city model.'); return }
    setBusy(true); setActionError(null)
    try { const result = await cityApi.createIncident(cityId, { incident_type: utilityType, title: `${utilityType[0].toUpperCase()}${utilityType.slice(1)} infrastructure emergency · ${asset.name}`, description: 'Manually reported synthetic infrastructure incident. Existing utility simulation state is not modified.', x: asset.x, y: asset.y, severity: utilitySeverity, related_utility_id: asset.id }); publishDisaster(cityId, result.snapshot); setSelectedId(result.incident.id) }
    catch (reason) { setActionError(reason instanceof Error ? reason.message : 'Infrastructure incident could not be created.') }
    finally { setBusy(false) }
  }
  const updateStatus = async (incident: DisasterIncident, status: DisasterStatus) => {
    if (!cityId) return
    setBusy(true); setActionError(null)
    try { const result = await cityApi.updateIncident(cityId, incident.id, status); publishDisaster(cityId, result.snapshot) }
    catch (reason) { setActionError(reason instanceof Error ? reason.message : 'Incident status could not be changed.') }
    finally { setBusy(false) }
  }
  const dispatch = async (incident: DisasterIncident) => {
    if (!cityId) return
    const compatibleIds = new Set(compatibleSelectedUnits.map((unit) => unit.id))
    const unitIds = selectedUnitIds.filter((id) => compatibleIds.has(id))
    if (!unitIds.length) { setActionError('Select at least one available unit compatible with the selected active incident.'); return }
    setBusy(true); setActionError(null)
    try { const result = await cityApi.dispatchUnits(cityId, incident.id, unitIds); publishDisaster(cityId, result.snapshot); setSelectedUnitIds((current) => current.filter((id) => !result.dispatched.some((unit) => unit.id === id))) }
    catch (reason) { setActionError(reason instanceof Error ? reason.message : 'Response units could not be dispatched.') }
    finally { setBusy(false) }
  }
  const completeUnit = async (unitId: string) => {
    if (!cityId) return
    setBusy(true); setActionError(null)
    try { const result = await cityApi.completeUnit(cityId, unitId); publishDisaster(cityId, result.snapshot) }
    catch (reason) { setActionError(reason instanceof Error ? reason.message : 'Unit response could not be completed.') }
    finally { setBusy(false) }
  }
  const planRoute = async () => {
    if (!cityId || !originId || !safeZoneId) return
    setBusy(true); setActionError(null); setRouteResult(null)
    try { setRouteResult(await cityApi.planEvacuation(cityId, { origin_intersection_id: originId, safe_zone_id: safeZoneId, algorithm })); await refresh() }
    catch (reason) { setActionError(reason instanceof Error ? reason.message : 'Evacuation route could not be calculated.') }
    finally { setBusy(false) }
  }

  const visibleIncidents = useMemo(() => (snapshot?.incidents ?? []).filter((item) => (typeFilter === 'all' || item.incident_type === typeFilter) && (severityFilter === 'all' || item.severity === severityFilter) && (statusFilter === 'all' || item.status === statusFilter)), [snapshot?.incidents, typeFilter, severityFilter, statusFilter])
  const selected = snapshot?.incidents.find((item) => item.id === selectedId) ?? visibleIncidents[0] ?? snapshot?.incidents[0] ?? null
  const availableZones = useMemo(() => snapshot?.safe_zones.filter((zone) => zone.safety_status === 'available') ?? [], [snapshot?.safe_zones])
  useEffect(() => {
    if (!availableZones.some((zone) => zone.id === safeZoneId)) {
      setSafeZoneId(availableZones[0]?.id ?? '')
      setRouteResult(null)
    }
  }, [safeZoneId, availableZones])
  useEffect(() => {
    if (!snapshot) return
    const availableIds = new Set(snapshot.emergency_units.filter((unit) => unit.available).map((unit) => unit.id))
    setSelectedUnitIds((current) => current.filter((id) => availableIds.has(id)))
  }, [snapshot?.emergency_units])
  const compatibleSelectedUnits = selected && selected.status !== 'RESOLVED'
    ? snapshot?.emergency_units.filter((unit) => unit.available && (selected.incident_type === 'fire' ? unit.vehicle_type === 'fire_engine' : unit.vehicle_type === 'ambulance' || unit.vehicle_type === 'rescue_vehicle')) ?? []
    : []
  const toggleUnit = (unitId: string) => setSelectedUnitIds((current) => current.includes(unitId) ? current.filter((id) => id !== unitId) : [...current, unitId])

  if (loadError) return <ErrorPanel message={loadError} />
  if (selectedCity && !available) return <CapabilityUnavailable cityName={selectedCity.name} module="Disaster" reason={selectedCity.capabilities?.disasters.reason ?? 'Disaster simulation capability is not registered.'} />
  return <div className="space-y-6">
    <PageHeading eyebrow={`Resilience operations · ${city?.city.name ?? 'selected city'} model`} title="Disaster management" description="Run the available flood and building-fire simulations, inspect exposed city infrastructure, plan hazard-avoiding routes, and dispatch the modeled emergency fleet. Results are advisory and do not represent real emergency operations." action={<div className="flex items-center gap-2"><StatusTag tone={snapshot?.impact_level === 'CRITICAL' || snapshot?.impact_level === 'HIGH' ? 'amber' : snapshot?.status === 'running' ? 'green' : 'quiet'} dot>{loading ? 'Connecting' : `${snapshot?.active_incidents ?? 0} active · ${snapshot?.impact_level ?? '—'} impact`}</StatusTag><Link to="/digital-city" className="button-secondary">Digital City <ArrowRight size={12} /></Link></div>} />
    {(actionError || snapshotError) && <div role="alert" className="flex items-center gap-2 border border-amber/20 bg-amber/[.05] p-3 text-xs text-amber"><CircleAlert size={14} />{actionError ?? snapshotError}</div>}
    {(cityLoading || loading) && !snapshot ? <div role="status" className={`${card} text-xs text-slate-400`}>Loading city and disaster state for {selectedCity?.name ?? 'selected city'}…</div> : snapshot && <>
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <MetricDisplay label="Active incidents" value={snapshot.active_incidents} note={`${snapshot.total_incidents} simulated total`} icon={<Siren size={15} />} />
        <MetricDisplay label="Flood / fire alerts" value={`${snapshot.flood_alerts} / ${snapshot.fire_alerts}`} note="High flood severity · active fires" icon={<Waves size={15} />} />
        <MetricDisplay label="Affected buildings / roads" value={`${snapshot.affected_building_count} / ${snapshot.affected_road_count}`} note={`${snapshot.affected_intersection_count} intersections exposed`} icon={<BuildingIcon />} />
        <MetricDisplay label="Utilities exposed" value={snapshot.affected_utility_count} note={`${snapshot.affected_districts.length} affected districts`} icon={<Activity size={15} />} />
        <MetricDisplay label="Emergency fleet" value={`${snapshot.available_units} available`} note={`${snapshot.dispatched_units} dispatched · ${snapshot.active_evacuation_routes.length} route plans`} icon={<Truck size={15} />} />
      </section>

      <section className="grid gap-4 xl:grid-cols-[1.2fr_.8fr]">
        <article className={card}><div className="flex flex-wrap items-center justify-between gap-3"><div><Eyebrow>Simulation controls</Eyebrow><h2 className="mt-1 text-sm font-medium text-white">City hazard runtime</h2></div><div className="flex flex-wrap gap-2">{snapshot.status === 'running' ? <button disabled={busy} onClick={() => void act('pause')} className="button-secondary"><Pause size={13} />Pause</button> : snapshot.status === 'paused' ? <button disabled={busy} onClick={() => void act('resume')} className="button-secondary"><Play size={13} />Resume</button> : <button disabled={busy} onClick={startSimulation} className="button-primary"><Play size={13} />Start flood scenario</button>}<button disabled={busy || snapshot.status === 'stopped'} onClick={() => void act('stop')} className="button-secondary"><Square size={12} />Stop</button></div></div>
          <div className="mt-5 grid gap-4 sm:grid-cols-2"><label className="text-[10px] text-slate-400">Rainfall scenario<select className="field mt-2 w-full" value={scenario} onChange={(event) => { setScenario(event.target.value as typeof scenario); setSettingsDirty(true) }}>{['light', 'moderate', 'heavy', 'extreme'].map((value) => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}</select></label><Slider label="Rainfall intensity" value={rainfall} min={0} max={200} step={1} format={(value) => `${value} mm/h`} onChange={(value) => { setRainfall(value); setSettingsDirty(true) }} /><Slider label="Rainfall duration" value={duration} min={0.1} max={24} step={0.1} format={(value) => `${value.toFixed(1)} h`} onChange={(value) => { setDuration(value); setSettingsDirty(true) }} /><Slider label="Simulation speed" value={speed} min={0.25} max={8} step={0.25} format={(value) => `${value.toFixed(2)}×`} onChange={(value) => { setSpeed(value); setSettingsDirty(true) }} /></div>
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4"><button disabled={busy} onClick={() => void createFlood()} className="button-secondary"><Waves size={13} />Create flood incident</button><span className="ml-auto text-[9px] text-slate-600">Rain {snapshot.rainfall_elapsed_h.toFixed(2)} / {snapshot.rainfall_duration_h.toFixed(1)} h · tick {snapshot.tick}</span></div>
        </article>
        <article className={card}><Eyebrow>Fire incident simulation</Eyebrow><h2 className="mt-1 text-sm font-medium text-white">Create building fire</h2><div className="mt-4 space-y-3"><label className="block text-[10px] text-slate-400">Existing city building<select className="field mt-2 w-full" value={fireBuildingId} onChange={(event) => setFireBuildingId(event.target.value)}>{(city?.buildings ?? []).map((building) => <option key={building.id} value={building.id}>{building.code} · {building.name}</option>)}</select></label><div className="grid grid-cols-2 gap-3"><label className="text-[10px] text-slate-400">Initial severity<select className="field mt-2 w-full" value={fireSeverity} onChange={(event) => setFireSeverity(event.target.value as DisasterSeverity)}>{severities.map((value) => <option key={value}>{value}</option>)}</select></label><label className="text-[10px] text-slate-400">Duration (minutes)<input className="field mt-2 w-full" type="number" min={1} max={240} value={fireDuration} onChange={(event) => setFireDuration(Math.min(240, Math.max(1, Number(event.target.value))))} /></label></div><button disabled={busy || !fireBuildingId} onClick={() => void createFire()} className="button-primary"><Flame size={13} />Create fire incident</button></div><p className="mt-3 text-[9px] leading-4 text-slate-600">Fire spread and containment are illustrative, not scientifically validated. Creating a fire starts the shared disaster simulation clock.</p></article>
      </section>

      <section className="grid gap-4 xl:grid-cols-3"><article className={card}><ChartTitle title="Incidents by type" note="Current simulated incident ledger" /><BarChart values={Object.entries(snapshot.incidents_by_type).map(([label, value]) => [label, value] as [string, number])} color="#56c9bd" /></article><article className={card}><ChartTitle title="Incidents by severity" note="Active incident distribution" /><BarChart values={severities.map((severity) => [severity, snapshot.incidents_by_severity[severity] ?? 0])} color="#dfb96b" /></article><article className={card}><ChartTitle title="Impact history" note="Affected city model entities by simulation tick" /><ImpactChart history={snapshot.history} /></article></section>

      <section className="grid gap-4 xl:grid-cols-[1.1fr_.9fr]"><article className={card}><div className="flex flex-wrap items-end justify-between gap-3"><div><Eyebrow>Incident management</Eyebrow><h2 className="mt-1 text-sm font-medium text-white">Live and resolved incidents</h2></div><div className="grid grid-cols-3 gap-2"><select aria-label="Filter incident type" className="field" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}><option value="all">All types</option>{['flood', 'fire', 'infrastructure', 'power', 'water'].map((item) => <option key={item}>{item}</option>)}</select><select aria-label="Filter incident severity" className="field" value={severityFilter} onChange={(event) => setSeverityFilter(event.target.value)}><option value="all">All severity</option>{severities.map((item) => <option key={item}>{item}</option>)}</select><select aria-label="Filter incident status" className="field" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">All status</option>{statuses.map((item) => <option key={item}>{item}</option>)}</select></div></div>
          <div className="mt-4 max-h-[390px] space-y-2 overflow-auto">{visibleIncidents.length ? visibleIncidents.map((incident) => <button key={incident.id} onClick={() => setSelectedId(incident.id)} className={`flex w-full flex-wrap items-center gap-3 border px-3 py-3 text-left transition-colors ${selected?.id === incident.id ? 'border-acid/35 bg-acid/[.035]' : 'border-line hover:border-line/80'}`}><span className={`grid h-8 w-8 place-items-center border ${incident.incident_type === 'fire' ? 'border-amber/20 text-amber' : 'border-teal/20 text-teal'}`}>{incident.incident_type === 'fire' ? <Flame size={14} /> : <AlertTriangle size={14} />}</span><span className="min-w-[150px] flex-1"><span className="block text-[10px] text-slate-200">{incident.title}</span><span className="mt-1 block text-[9px] text-slate-600">{incident.incident_type} · {incident.affected_districts.join(', ') || 'No district impact'} · {Math.round(incident.elapsed_seconds)} s</span></span><StatusTag tone={incident.severity === 'CRITICAL' || incident.severity === 'HIGH' ? 'amber' : 'quiet'}>{incident.severity}</StatusTag><StatusTag tone={incident.status === 'RESOLVED' ? 'quiet' : incident.status === 'RESPONDING' ? 'green' : 'amber'}>{incident.status}</StatusTag></button>) : <div className="border border-dashed border-line p-6 text-center text-[10px] text-slate-500">No incidents match these filters. Create a flood or fire scenario to begin.</div>}</div>
        </article>
        <article className={card}><div className="flex items-start justify-between gap-3"><div><Eyebrow>Incident detail and impact</Eyebrow><h2 className="mt-1 text-sm font-medium text-white">{selected?.title ?? 'Select an incident'}</h2></div>{selected && <StatusTag tone={selected.impact_level === 'HIGH' || selected.impact_level === 'CRITICAL' ? 'amber' : 'quiet'}>{selected.impact_level} impact</StatusTag>}</div>{selected ? <><p className="mt-2 text-[10px] leading-5 text-slate-500">{selected.description}</p><div className="mt-4 grid grid-cols-2 gap-4"><Detail label="Type" value={selected.incident_type} /><Detail label="Status" value={selected.status} /><Detail label="Severity" value={selected.severity} /><Detail label="Affected districts" value={selected.affected_districts.join(', ') || 'None'} /><Detail label="Affected buildings" value={String(selected.affected_building_ids.length)} /><Detail label="Affected roads" value={String(selected.affected_road_ids.length)} /><Detail label="Affected intersections" value={String(selected.affected_intersection_ids.length)} /><Detail label="Affected utilities" value={String(selected.affected_utility_ids.length)} /><Detail label="Assigned units" value={String(selected.assigned_unit_ids.length)} /><Detail label="Response priority" value={selected.response_priorities.join(', ') || 'Monitor conditions'} /></div><div className="mt-4 flex flex-wrap gap-2"><select aria-label="Update incident status" className="field" disabled={busy} value={selected.status} onChange={(event) => void updateStatus(selected, event.target.value as DisasterStatus)}>{statuses.map((value) => <option key={value}>{value}</option>)}</select><button disabled={busy || selected.status === 'RESOLVED' || selectedUnitIds.filter((id) => compatibleSelectedUnits.some((unit) => unit.id === id)).length === 0} onClick={() => void dispatch(selected)} className="button-primary"><Truck size={13} />Dispatch {selectedUnitIds.filter((id) => compatibleSelectedUnits.some((unit) => unit.id === id)).length || 'selected'} unit{selectedUnitIds.filter((id) => compatibleSelectedUnits.some((unit) => unit.id === id)).length === 1 ? '' : 's'}</button></div><p className="mt-2 text-[9px] text-slate-600">Resolve this incident with the status selector. Select compatible available units in the fleet panel before dispatch.</p></> : <div className="mt-4 text-[10px] text-slate-500">Create or select an incident to inspect impact and response controls.</div>}</article></section>

      <section className="grid gap-4 xl:grid-cols-[1fr_1fr]"><article className={card}><div className="flex items-start justify-between"><div><Eyebrow>Evacuation route planning</Eyebrow><h2 className="mt-1 text-sm font-medium text-white">Safe-zone route candidates</h2></div><StatusTag tone="quiet">Dijkstra / A*</StatusTag></div><div className="mt-4 grid gap-3 sm:grid-cols-3"><label className="text-[10px] text-slate-400">Origin intersection<select className="field mt-2 w-full" value={originId} onChange={(event) => { setOriginId(event.target.value); setRouteResult(null) }} disabled={!city?.intersections.length}>{(city?.intersections ?? []).map((item) => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}</select></label><label className="text-[10px] text-slate-400">Safe zone<select className="field mt-2 w-full" value={safeZoneId} onChange={(event) => { setSafeZoneId(event.target.value); setRouteResult(null) }} disabled={!availableZones.length}>{snapshot.safe_zones.map((zone) => <option key={zone.id} disabled={zone.safety_status !== 'available'} value={zone.id}>{zone.code} · {zone.name} ({zone.safety_status})</option>)}</select></label><label className="text-[10px] text-slate-400">Algorithm<select className="field mt-2 w-full" value={algorithm} onChange={(event) => { setAlgorithm(event.target.value as typeof algorithm); setRouteResult(null) }}><option value="astar">A*</option><option value="dijkstra">Dijkstra</option></select></label></div><button disabled={busy || !originId || !safeZoneId} onClick={() => void planRoute()} className="button-primary mt-3"><Route size={13} />Calculate safe routes</button>{!availableZones.length && <p className="mt-3 text-[9px] text-amber">No safe zones are currently available for routing.</p>}{routeResult && <div className={`mt-4 border p-3 ${routeResult.status === 'routes_available' ? 'border-teal/20 bg-teal/[.035]' : 'border-amber/20 bg-amber/[.035]'}`}><div className="text-[10px] text-slate-200">{routeResult.status === 'routes_available' ? `${routeResult.routes.length} route recommendation${routeResult.routes.length === 1 ? '' : 's'}` : 'No safe route available'}</div><p className="mt-1 text-[9px] leading-4 text-slate-500">{routeResult.message}</p>{routeResult.routes.map((route) => <div key={route.id} className="mt-3 border-t border-line/70 pt-2 text-[9px] text-slate-400"><div className="flex justify-between gap-2"><span>Route {route.rank} · {routeResult.algorithm.toUpperCase()}</span><span>{number(route.distance_m)} m · {(route.estimated_travel_time_s / 60).toFixed(1)} min</span></div><div className="mt-1 leading-4"><span className="text-slate-600">Intersections: </span>{route.intersection_ids.map((id) => city?.intersections.find((item) => item.id === id)?.code ?? id.slice(0, 8)).join(' → ')}</div><div className="mt-1 leading-4"><span className="text-slate-600">Road links: </span>{route.road_ids.map((id) => city?.roads.find((item) => item.id === id)?.code ?? id.slice(0, 8)).join(' · ') || 'No road links'}</div></div>)}</div>}</article>
        <article className={card}><div className="flex items-start justify-between gap-3"><div><Eyebrow>Emergency fleet monitoring</Eyebrow><h2 className="mt-1 text-sm font-medium text-white">Synthetic response units</h2></div><StatusTag tone="quiet">{snapshot.emergency_units.length} units</StatusTag></div><p className="mt-2 text-[9px] text-slate-600">Select available units compatible with the selected active incident, then dispatch from incident details.</p><div className="mt-3 space-y-2">{snapshot.emergency_units.map((unit) => { const canSelect = compatibleSelectedUnits.some((candidate) => candidate.id === unit.id); const routeNodes = unit.route_intersection_ids.map((id) => city?.intersections.find((item) => item.id === id)?.code ?? id.slice(0, 8)); const routeRoads = unit.assigned_route_road_ids.map((id) => city?.roads.find((item) => item.id === id)?.code ?? id.slice(0, 8)); return <div key={unit.id} className="flex flex-wrap items-center gap-3 border-b border-line/70 py-2.5"><input aria-label={`Select ${unit.code} for dispatch`} type="checkbox" className="accent-acid" checked={selectedUnitIds.includes(unit.id)} disabled={busy || !canSelect} onChange={() => toggleUnit(unit.id)} /><span className="grid h-7 w-7 place-items-center border border-line text-teal"><Truck size={12} /></span><div className="min-w-[120px] flex-1"><div className="text-[10px] text-slate-200">{unit.code} · {unit.vehicle_type.replace('_', ' ')}</div><div className="mt-1 text-[9px] text-slate-600">{unit.assigned_incident_id ? `Incident ${unit.assigned_incident_id.slice(0, 8)}` : `Home node ${unit.home_location.intersection_id.slice(0, 8)}`}</div>{routeNodes.length > 0 && <div className="mt-1 text-[9px] leading-4 text-slate-500">Intersections: {routeNodes.join(' → ')}</div>}{routeRoads.length > 0 && <div className="mt-1 text-[9px] leading-4 text-slate-600">Roads: {routeRoads.join(' · ')}</div>}</div><StatusTag tone={unit.available ? 'green' : 'amber'}>{unit.status}</StatusTag>{unit.estimated_arrival_seconds !== null && <span className="text-[9px] text-slate-500">ETA {(unit.estimated_arrival_seconds / 60).toFixed(1)} min</span>}{['ARRIVED', 'BUSY'].includes(unit.status) && <button disabled={busy} onClick={() => void completeUnit(unit.id)} className="text-[9px] text-acid">Complete response · return to base</button>}{unit.status === 'RETURNING' && <span className="text-[9px] text-slate-500">Returning to base</span>}</div> })}</div></article></section>

      <section className="grid gap-4 xl:grid-cols-[1fr_1fr]"><article className={card}><div className="flex items-start justify-between gap-3"><div><Eyebrow>Safe zones and assembly points</Eyebrow><h2 className="mt-1 text-sm font-medium text-white">Model-generated locations</h2></div><LocateFixed size={15} className="text-teal" /></div><div className="mt-3 space-y-2">{snapshot.safe_zones.map((zone) => <div key={zone.id} className="flex items-center gap-3 border border-line px-3 py-2.5"><span className="h-2 w-2 rounded-full bg-teal" /><div className="min-w-[120px] flex-1"><div className="text-[10px] text-slate-200">{zone.name}</div><div className="mt-1 font-mono text-[9px] text-slate-600">{zone.code} · Intersection {zone.intersection_id.slice(0, 8)}</div></div><span className="text-[9px] text-slate-500">{zone.occupancy} / {zone.capacity} occupancy</span><StatusTag tone={zone.safety_status === 'available' ? 'green' : 'amber'}>{zone.safety_status}</StatusTag></div>)}</div><p className="mt-3 text-[9px] leading-4 text-slate-600">Safe-zone capacity is illustrative. Occupancy remains zero because this phase does not simulate or estimate resident movement.</p></article>
        <article className={card}><div className="flex items-start justify-between"><div><Eyebrow>Report an infrastructure emergency</Eyebrow><h2 className="mt-1 text-sm font-medium text-white">Power, water or general asset exposure</h2></div><Shield size={15} className="text-amber" /></div><div className="mt-4 grid grid-cols-2 gap-3"><label className="text-[10px] text-slate-400">Emergency type<select className="field mt-2 w-full" value={utilityType} onChange={(event) => setUtilityType(event.target.value as typeof utilityType)}><option value="infrastructure">Infrastructure</option><option value="power">Power</option><option value="water">Water</option></select></label><label className="text-[10px] text-slate-400">Severity<select className="field mt-2 w-full" value={utilitySeverity} onChange={(event) => setUtilitySeverity(event.target.value as DisasterSeverity)}>{severities.map((value) => <option key={value}>{value}</option>)}</select></label></div><button disabled={busy} onClick={() => void createUtilityIncident()} className="button-secondary mt-3"><Siren size={13} />Create infrastructure incident</button><p className="mt-3 text-[9px] leading-4 text-slate-600">The incident is added to this disaster runtime; it does not alter the Energy or Water simulation state.</p></article></section>

      {snapshot.affected_utilities.length > 0 && <section className={card}><Eyebrow>Cross-module infrastructure exposure · read-only</Eyebrow><div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{snapshot.affected_utilities.map((asset) => <div key={asset.id} className="border border-amber/20 bg-amber/[.025] p-3"><div className="flex justify-between gap-2"><div className="text-[10px] text-slate-200">{asset.name}</div><StatusTag tone="amber">Exposed</StatusTag></div><div className="mt-1 text-[9px] text-slate-500">{asset.code} · {asset.hazard_types.join(' + ')} · {asset.flood_depth_m.toFixed(2)} m flood exposure · stored status {asset.recorded_status}</div></div>)}</div><p className="mt-2 text-[9px] text-slate-600">Infrastructure status comes from saved city records. Hazard exposure is calculated from the current illustrative model; other module state is not overwritten.</p></section>}

      <p className="text-[9px] leading-4 text-slate-600">{snapshot.model_note} Flood and fire calculations, terrain susceptibility and drainage, safe-zone locations/capacity, and emergency units are synthetic educational approximations. Evacuation routes are simulated recommendations, not certified safety instructions. The runtime is process-local and resets on backend restart.</p>
    </>}
  </div>
}

function BuildingIcon() { return <LocateFixed size={15} /> }
function Eyebrow({ children }: { children: ReactNode }) { return <div className="text-[9px] font-semibold uppercase tracking-[.16em] text-slate-500">{children}</div> }
function Detail({ label, value }: { label: string; value: string }) { return <div><div className="text-[9px] uppercase tracking-wider text-slate-600">{label}</div><div className="mt-1 break-words text-[10px] text-slate-200">{value}</div></div> }
function Slider({ label, value, min, max, step, format, onChange }: { label: string; value: number; min: number; max: number; step: number; format: (value: number) => string; onChange: (value: number) => void }) { return <label className="text-[10px] text-slate-400">{label}<span className="float-right text-white">{format(value)}</span><input className="mt-2 w-full accent-acid" type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} /></label> }
function ChartTitle({ title, note }: { title: string; note: string }) { return <div><Eyebrow>{title}</Eyebrow><div className="mt-1 text-[9px] text-slate-600">{note}</div></div> }
function BarChart({ values, color }: { values: [string, number][]; color: string }) { const max = Math.max(1, ...values.map(([, value]) => value)); return <div className="mt-4 space-y-3">{values.map(([label, value]) => <div key={label}><div className="mb-1 flex justify-between text-[9px] text-slate-400"><span className="capitalize">{label}</span><span>{value}</span></div><div className="h-1.5 bg-elevated"><div className="h-full transition-[width]" style={{ width: `${value / max * 100}%`, background: color }} /></div></div>)}</div> }
function ImpactChart({ history }: { history: DisasterSnapshot['history'] }) { if (history.length < 2) return <div className="mt-4 grid h-[110px] place-items-center border border-dashed border-line text-[9px] text-slate-500">Simulation ticks will populate incident history.</div>; const max = Math.max(1, ...history.flatMap((item) => [item.active_incidents, item.resolved_incidents, item.flooded_roads, item.affected_buildings])); const points = (get: (item: DisasterSnapshot['history'][number]) => number) => history.map((item, index) => `${index / (history.length - 1) * 450 + 10},${96 - get(item) / max * 84}`).join(' '); return <div className="mt-4"><div className="mb-2 flex flex-wrap gap-3 text-[8px] text-slate-500"><span>Active</span><span>Resolved</span><span>Hazard roads</span><span>Affected buildings</span></div><svg viewBox="0 0 470 104" className="h-[112px] w-full"><path d="M10 12H460M10 54H460M10 96H460" stroke="#2a3025" /><polyline points={points((item) => item.active_incidents)} fill="none" stroke="#d1f36a" strokeWidth="2" /><polyline points={points((item) => item.resolved_incidents)} fill="none" stroke="#8b9caf" strokeWidth="1.6" /><polyline points={points((item) => item.flooded_roads)} fill="none" stroke="#56c9bd" strokeWidth="2" /><polyline points={points((item) => item.affected_buildings)} fill="none" stroke="#dfb96b" strokeWidth="2" /></svg></div> }
function ErrorPanel({ message }: { message: string }) { return <div role="alert" className={`${card} flex items-center gap-2 text-xs text-amber`}><CircleAlert size={15} />{message}</div> }
