import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Activity, ArrowRight, CircleAlert, Pause, Play, Route, Square, Truck } from 'lucide-react'
import { PageHeading } from '../../components/ui/PageHeading'
import { StatusTag } from '../../components/ui/StatusTag'
import { MetricDisplay } from '../../components/ui/MetricDisplay'
import { cityApi, type CityMap, type TrafficSnapshot } from '../../lib/cityApi'
import { publishTraffic, useTrafficSnapshot } from './useTrafficSnapshot'
import { useSelectedCity } from '../shared/SelectedCityContext'
import { CapabilityUnavailable } from '../shared/CapabilityUnavailable'

type RouteResult = { algorithm: string; baseline: { road_ids: string[]; distance_m: number; travel_time_s: number } | null; optimized: { road_ids: string[]; distance_m: number; travel_time_s: number }; travel_time_saved_s: number | null }
const card = 'border border-line bg-panel p-4 sm:p-5'

export function TrafficPage() {
  const [map, setMap] = useState<CityMap | null>(null)
  const { cityId, city } = useSelectedCity()
  const available = city?.capabilities?.traffic_simulation.status === 'simulated'
  const [loadError, setLoadError] = useState<string | null>(null)
  const [density, setDensity] = useState(0.45)
  const [speed, setSpeed] = useState(1)
  const [origin, setOrigin] = useState('')
  const [destination, setDestination] = useState('')
  const [route, setRoute] = useState<RouteResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const { snapshot, error: trafficError, loading } = useTrafficSnapshot(available ? cityId : null)

  useEffect(() => {
    if (!available || !cityId || !snapshot || snapshot.status === 'stopped') return
    const timer = window.setTimeout(() => { void cityApi.configureTraffic(cityId, { density, simulation_speed: speed }).then((result) => publishTraffic(cityId, result)).catch((error: unknown) => setActionError(error instanceof Error ? error.message : 'Simulation settings could not be applied.')) }, 350)
    return () => window.clearTimeout(timer)
  }, [available, cityId, density, speed, snapshot?.status])

  useEffect(() => {
    const controller = new AbortController()
    setMap(null); setRoute(null); setLoadError(null); setActionError(null)
    if (!cityId || !available) return () => controller.abort()
    cityApi.map(cityId, controller.signal).then((data) => { if (!controller.signal.aborted) { setMap(data); setOrigin(data.intersections[0]?.id ?? ''); setDestination(data.intersections[1]?.id ?? '') } })
      .catch((error: unknown) => { if (!controller.signal.aborted) setLoadError(error instanceof Error ? error.message : 'City graph could not be loaded.') })
    return () => controller.abort()
  }, [cityId, available])

  const run = async (operation: () => Promise<TrafficSnapshot>) => {
    if (!cityId) return
    setBusy(true); setActionError(null)
    try { publishTraffic(cityId, await operation()) }
    catch (error) { setActionError(error instanceof Error ? error.message : 'Traffic action failed.') }
    finally { setBusy(false) }
  }
  const act = (action: 'pause' | 'resume' | 'stop') => cityId && run(() => cityApi.trafficAction(cityId, action))
  const activeClosures = snapshot?.roads.filter((road) => road.closed) ?? []
  const signalCounts = snapshot?.signals.reduce((total, signal) => ({ ...total, [signal.state]: total[signal.state] + 1 }), { green: 0, amber: 0, red: 0 })
  const optimize = async () => {
    if (!available || !cityId) return
    setBusy(true); setActionError(null)
    try { setRoute(await cityApi.optimizeRoute(cityId, { origin_intersection_id: origin, destination_intersection_id: destination, algorithm: 'astar' })); publishTraffic(cityId, await cityApi.traffic(cityId)) }
    catch (error) { setActionError(error instanceof Error ? error.message : 'Route planning failed.') }
    finally { setBusy(false) }
  }

  if (city && !available) return <CapabilityUnavailable cityName={city.name} module="Traffic" reason={city.capabilities?.traffic.reason ?? 'Traffic simulation capability is not registered.'} />
  if (loadError) return <div className="border border-line bg-panel p-6 text-sm text-amber">{loadError}</div>
  return <div className="space-y-6">
    <PageHeading eyebrow={`Mobility systems · ${city?.name ?? 'selected city'}`} title="Traffic intelligence" description="Operate the traffic simulation over the selected city’s stored intersection and road graph. Conditions update from the city-scoped simulation runtime." action={<StatusTag tone={snapshot?.status === 'running' ? 'green' : 'quiet'} dot>{loading ? 'Connecting' : snapshot?.status ?? 'Unavailable'}</StatusTag>} />
    {(trafficError || actionError) && <div role="alert" className="flex items-center gap-2 border border-amber/20 bg-amber/[.05] p-3 text-xs text-amber"><CircleAlert size={14} />{actionError ?? trafficError}</div>}
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <MetricDisplay label="Active vehicles" value={snapshot?.total_vehicles ?? '—'} note={snapshot ? `Simulation tick ${snapshot.tick}` : 'Awaiting API'} icon={<Truck size={15} />} />
      <MetricDisplay label="Average observed speed" value={snapshot?.average_speed_kph == null ? '—' : `${snapshot.average_speed_kph} km/h`} note="Occupied roads only" icon={<Activity size={15} />} />
      <MetricDisplay label="Congested road share" value={snapshot ? `${snapshot.congestion_pct}%` : '—'} note="High congestion roads" icon={<Activity size={15} />} />
      <MetricDisplay label="Road closures" value={snapshot ? activeClosures.length : '—'} note={snapshot ? `${snapshot.signals.length} signalized intersections` : 'Current network state'} icon={<Route size={15} />} />
    </section>
    <section className="grid gap-4 xl:grid-cols-[1.35fr_.65fr]">
      <article className={`${card} space-y-4`}>
        <div className="flex flex-wrap items-start justify-between gap-3"><div><div className="text-[9px] font-semibold uppercase tracking-[.16em] text-slate-500">Simulation controls</div><h2 className="mt-1 text-sm font-medium text-white">Run the city traffic model</h2></div><div className="flex gap-2">{snapshot?.status === 'running' ? <button disabled={busy} onClick={() => void act('pause')} className="button-secondary"><Pause size={13} />Pause</button> : snapshot?.status === 'paused' ? <button disabled={busy} onClick={() => void act('resume')} className="button-secondary"><Play size={13} />Resume</button> : <button disabled={busy || loading} onClick={() => cityId && void run(() => cityApi.startTraffic(cityId, density, speed))} className="button-primary"><Play size={13} />Start</button>}<button disabled={busy || snapshot?.status === 'stopped'} onClick={() => void act('stop')} className="button-secondary"><Square size={12} />Stop</button></div></div>
        <div className="grid gap-4 sm:grid-cols-2"><label className="text-[10px] text-slate-400">Demand density <span className="float-right text-white">{Math.round(density * 100)}%</span><input className="mt-2 w-full accent-acid" type="range" min="0" max="1" step="0.05" value={density} onChange={(event) => setDensity(Number(event.target.value))} onMouseUp={() => snapshot?.status === 'running' && cityId && void run(() => cityApi.configureTraffic(cityId, { density }))} onTouchEnd={() => snapshot?.status === 'running' && cityId && void run(() => cityApi.configureTraffic(cityId, { density }))} /></label><label className="text-[10px] text-slate-400">Simulation speed <span className="float-right text-white">{speed.toFixed(2)}×</span><input className="mt-2 w-full accent-acid" type="range" min="0.25" max="8" step="0.25" value={speed} onChange={(event) => setSpeed(Number(event.target.value))} onMouseUp={() => snapshot?.status === 'running' && cityId && void run(() => cityApi.configureTraffic(cityId, { simulation_speed: speed }))} onTouchEnd={() => snapshot?.status === 'running' && cityId && void run(() => cityApi.configureTraffic(cityId, { simulation_speed: speed }))} /></label></div>
        <div className="flex flex-wrap gap-4 border-t border-line pt-3 text-[10px] text-slate-400"><span>Signal state</span>{(['green', 'amber', 'red'] as const).map((state) => <span key={state} className="inline-flex items-center gap-1.5 capitalize"><i className={`h-1.5 w-1.5 rounded-full ${state === 'green' ? 'bg-teal' : state === 'amber' ? 'bg-amber' : 'bg-rose-400'}`} />{state} {signalCounts?.[state] ?? '—'}</span>)}<Link to="/digital-city" className="ml-auto text-acid hover:text-white">Open city view <ArrowRight size={12} className="inline" /></Link></div>
      </article>
      <article className={card}><div className="text-[9px] font-semibold uppercase tracking-[.16em] text-slate-500">Network conditions</div><div className="mt-3 max-h-[238px] space-y-2 overflow-auto">{snapshot?.roads.map((road) => { const source = map?.roads.find((item) => item.id === road.road_id); return <div key={road.road_id} className="flex items-center gap-2 text-[10px]"><span className="w-10 font-mono text-slate-500">{road.code}</span><span className="min-w-0 flex-1 truncate text-slate-300">{source?.name ?? 'Road segment'}</span><span className="tabular-nums text-slate-400">{road.vehicle_count} veh</span><i className={`h-1.5 w-1.5 rounded-full ${road.closed ? 'bg-rose-400' : road.congestion_level === 'high' ? 'bg-rose-400' : road.congestion_level === 'moderate' ? 'bg-amber' : 'bg-teal'}`} /><button disabled={busy} onClick={() => cityId && void run(() => road.closed ? cityApi.reopenRoad(cityId, road.road_id) : cityApi.closeRoad(cityId, road.road_id).then((result) => result.snapshot))} className="text-acid hover:text-white disabled:opacity-50">{road.closed ? 'Reopen' : 'Close'}</button></div> })}{!snapshot && <p className="text-xs text-slate-500">{loading ? 'Loading road conditions…' : 'Road conditions unavailable.'}</p>}</div></article>
    </section>
    <section className="grid gap-4 xl:grid-cols-[.8fr_1.2fr]">
      <article className={card}><div className="flex items-center gap-2 text-[9px] font-semibold uppercase tracking-[.16em] text-slate-500"><Route size={13} />Alternative route planner</div><p className="mt-2 text-[10px] leading-5 text-slate-500">Compare the unconstrained baseline with a traffic aware route that excludes closed roads.</p><div className="mt-4 grid gap-2 sm:grid-cols-2"><select aria-label="Route origin" value={origin} onChange={(e) => setOrigin(e.target.value)} className="field">{map?.intersections.map((node) => <option key={node.id} value={node.id}>{node.code} · {node.name}</option>)}</select><select aria-label="Route destination" value={destination} onChange={(e) => setDestination(e.target.value)} className="field">{map?.intersections.map((node) => <option key={node.id} value={node.id}>{node.code} · {node.name}</option>)}</select></div><button disabled={busy || !origin || !destination || origin === destination} onClick={() => void optimize()} className="button-primary mt-3">Optimize with A* <ArrowRight size={13} /></button></article>
      <article className={card}><div className="text-[9px] font-semibold uppercase tracking-[.16em] text-slate-500">Before / after · estimated route</div>{route ? <div className="mt-4 grid gap-4 sm:grid-cols-2"><div><div className="text-[10px] text-slate-500">Baseline · {route.baseline?.road_ids.length ?? 0} links</div><div className="mt-1 text-lg text-white">{route.baseline ? `${Math.round(route.baseline.travel_time_s / 60)} min` : 'Unavailable'}</div><div className="text-[9px] text-slate-500">{route.baseline ? `${Math.round(route.baseline.distance_m)} m` : ''}</div></div><div><div className="text-[10px] text-slate-500">Optimized · {route.optimized.road_ids.length} links</div><div className="mt-1 text-lg text-acid">{Math.round(route.optimized.travel_time_s / 60)} min</div><div className="text-[9px] text-slate-500">{Math.round(route.optimized.distance_m)} m · {route.algorithm.toUpperCase()}</div></div><div className="sm:col-span-2 border-t border-line pt-3 text-[10px] text-slate-300">Estimated time difference: <strong className="text-white">{route.travel_time_saved_s == null ? '—' : `${Math.round(Math.abs(route.travel_time_saved_s))} s ${route.travel_time_saved_s >= 0 ? 'saved' : 'longer'}`}</strong><span className="ml-2 text-slate-500">Optimized path highlighted in Digital City.</span></div></div> : <p className="mt-4 text-xs text-slate-500">Request a route to compare travel times. Road closures are applied to the optimized route.</p>}</article>
    </section>
  </div>
}

