import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Activity, AlertTriangle, Building2, Droplets, Gauge, Radio, Route, Zap } from 'lucide-react'
import { PageHeading } from '../../components/ui/PageHeading'
import { StatusTag } from '../../components/ui/StatusTag'
import { useCityContext } from '../shared/useCityContext'
import { useTrafficSnapshot } from '../traffic/useTrafficSnapshot'
import { useEnergySnapshot } from '../energy/useEnergySnapshot'
import { useWaterSnapshot } from '../water/useWaterSnapshot'
import { useDisasterSnapshot } from '../disasters/useDisasterSnapshot'
import type { DisasterHistory, EnergyHistory, WaterHistory } from '../../lib/cityApi'

type ModuleFilter = 'all' | 'traffic' | 'energy' | 'water' | 'disaster'
type RangeFilter = 'all' | '900' | '3600' | '86400'
const panel = 'border border-line bg-panel p-4 sm:p-5'
const format = (value: number, digits = 0) => new Intl.NumberFormat(undefined, { maximumFractionDigits: digits }).format(value)

export function AnalyticsPage() {
  const city = useCityContext()
  const trafficAvailable = city.city?.capabilities?.traffic.available ?? false
  const energyAvailable = city.city?.capabilities?.energy.available ?? false
  const waterAvailable = city.city?.capabilities?.water.available ?? false
  const disasterAvailable = city.city?.capabilities?.disasters.available ?? false
  const traffic = useTrafficSnapshot(trafficAvailable ? city.cityId || null : null)
  const energy = useEnergySnapshot(energyAvailable ? city.cityId || null : null)
  const water = useWaterSnapshot(waterAvailable ? city.cityId || null : null)
  const disaster = useDisasterSnapshot(disasterAvailable ? city.cityId || null : null)
  const [moduleFilter, setModuleFilter] = useState<ModuleFilter>('all')
  const [range, setRange] = useState<RangeFilter>('all')
  const cutoff = range === 'all' ? null : Number(range)
  const filteredHistory = <T extends { elapsed_seconds: number }>(history: T[]) => {
    if (!cutoff || !history.length) return history
    const latest = history[history.length - 1].elapsed_seconds
    return history.filter((point) => point.elapsed_seconds >= latest - cutoff)
  }
  const energyHistory = useMemo(() => filteredHistory(energy.snapshot?.history ?? []), [energy.snapshot?.history, range])
  const waterHistory = useMemo(() => filteredHistory(water.snapshot?.history ?? []), [water.snapshot?.history, range])
  const disasterHistory = useMemo(() => filteredHistory(disaster.snapshot?.history ?? []), [disaster.snapshot?.history, range])
  const infrastructure = useMemo(() => {
    const assets = [
      ...(energy.snapshot?.assets.map((asset) => ({ label: asset.code, healthy: asset.operational_status === 'operational' })) ?? []),
      ...(water.snapshot?.assets.map((asset) => ({ label: asset.code, healthy: asset.operational_status === 'operational' })) ?? []),
      ...(water.snapshot?.pipelines.map((pipe) => ({ label: pipe.code, healthy: pipe.operational_status === 'normal' })) ?? []),
    ]
    const healthy = assets.filter((asset) => asset.healthy).length
    return { assets, healthy, unavailable: assets.length - healthy, pct: assets.length ? healthy / assets.length * 100 : null }
  }, [energy.snapshot?.assets, water.snapshot?.assets, water.snapshot?.pipelines])

  if (city.loading && (!city.dashboard || !city.map)) return <div role="status" className={`${panel} text-xs text-slate-400`}>Loading city analytics from backend…</div>
  if (city.error) return <div role="alert" className={`${panel} flex flex-wrap items-center justify-between gap-3 text-xs text-amber`}>{city.error}<button onClick={city.retry} className="button-secondary">Retry</button></div>
  if (!city.dashboard || !city.map) return <div className={`${panel} text-xs text-slate-400`}>No city model is available from the backend.</div>

  const dashboard = city.dashboard
  const map = city.map
  const moduleErrors = [traffic.error, energy.error, water.error, disaster.error].filter(Boolean)
  const show = (module: ModuleFilter) => moduleFilter === 'all' || moduleFilter === module
  const trafficRoads = traffic.snapshot?.roads ?? []
  const incidentTypes = Object.entries(disaster.snapshot?.incidents_by_type ?? {}).map(([name, value]) => [name, value] as [string, number])
  const incidentSeverities = Object.entries(disaster.snapshot?.incidents_by_severity ?? {}).map(([name, value]) => [name, value] as [string, number])

  return <div className="space-y-6">
    <PageHeading eyebrow="Urban intelligence · city inventory and simulation samples" title="City analytics" description="Review stored inventory and snapshots from enabled synthetic simulations. No verified live operational feeds or fabricated historical series are shown." action={<div className="flex flex-wrap items-center gap-2"><StatusTag tone="quiet">Simulation snapshots only</StatusTag><select aria-label="Filter city" className="field" value={city.cityId} onChange={(event) => city.setCityId(event.target.value)}>{city.cities.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>} />
    <div className="border border-line bg-panel px-4 py-3 text-[10px] leading-5 text-slate-400">{city.city?.is_simulated ? `${city.city.name} uses synthetic educational simulation models.` : `${city.city?.name ?? 'Selected city'} has no operational simulation configured.`} Live traffic, power, water, sensor and emergency feeds are not connected. Geographic import status is independent of simulation capability.</div>
    <div className="flex flex-wrap items-center gap-3 border border-line bg-panel px-4 py-3"><label className="flex items-center gap-2 text-[9px] uppercase tracking-wider text-slate-500">Module<select aria-label="Filter analytics module" className="field" value={moduleFilter} onChange={(event) => setModuleFilter(event.target.value as ModuleFilter)}><option value="all">All modules</option><option value="traffic">Traffic</option><option value="energy">Energy</option><option value="water">Water</option><option value="disaster">Disasters</option></select></label><label className="flex items-center gap-2 text-[9px] uppercase tracking-wider text-slate-500">History window<select aria-label="Filter historical time range" className="field" value={range} onChange={(event) => setRange(event.target.value as RangeFilter)}><option value="all">All retained samples</option><option value="900">Last 15 simulated min</option><option value="3600">Last simulated hour</option><option value="86400">Last simulated day</option></select></label><span className="ml-auto text-[9px] text-slate-600">Range filters retained simulation samples; it does not query archived records.</span></div>
    {moduleErrors.length > 0 && <div role="alert" className="border border-amber/20 bg-amber/[.04] px-4 py-3 text-[10px] leading-5 text-amber">Some live modules are unavailable: {[traffic.error && 'traffic', energy.error && 'energy', water.error && 'water', disaster.error && 'disaster'].filter(Boolean).join(', ')}. Other API-backed data remains visible.</div>}

    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      <MetricCard icon={<Building2 size={14} />} label="City inventory" value={`${dashboard.metrics.total_buildings} buildings`} note={`${dashboard.metrics.total_road_segments} roads · ${dashboard.metrics.total_intersections} intersections`} extra={`${map.signals.length} signals · ${dashboard.metrics.total_sensors} sensors · ${dashboard.metrics.total_utility_assets} utility assets`} />
      {show('traffic') && <MetricCard icon={<Route size={14} />} label="Traffic · simulation snapshot" value={`${traffic.snapshot ? format(traffic.snapshot.congestion_pct, 1) + '%' : 'Unavailable'} congestion`} note={`${traffic.snapshot?.average_speed_kph == null ? '—' : format(traffic.snapshot.average_speed_kph, 1) + ' km/h'} modeled average speed`} extra={`${traffic.snapshot?.total_vehicles ?? '—'} modeled vehicles · ${traffic.snapshot?.status ?? 'unavailable'}`} />}
      {show('energy') && <MetricCard icon={<Zap size={14} />} label="Energy · simulation snapshot" value={energy.snapshot ? `${format(energy.snapshot.demand_kw)} kW modeled demand` : 'Unavailable'} note={`${energy.snapshot ? format(energy.snapshot.generation_kw) : '—'} kW modeled generation · ${energy.snapshot ? format(energy.snapshot.utilization_pct, 1) : '—'}% grid utilization`} extra={`${energy.snapshot?.distribution_status ?? 'unavailable'} · ${energy.snapshot?.status ?? ''}`} />}
      {show('water') && <MetricCard icon={<Droplets size={14} />} label="Water · simulation snapshot" value={water.snapshot ? `${format(water.snapshot.demand_m3h)} m³/h modeled demand` : 'Unavailable'} note={`${water.snapshot ? format(water.snapshot.treated_supply_m3h) : '—'} m³/h modeled treated supply`} extra={`${water.snapshot ? format(water.snapshot.reservoir_pct, 1) : '—'}% reservoir · ${water.snapshot ? format(water.snapshot.water_loss_pct, 1) : '—'}% modeled loss`} />}
      {show('disaster') && <MetricCard icon={<AlertTriangle size={14} />} label="Disaster response · simulation snapshot" value={`${disaster.snapshot?.active_incidents ?? '—'} active incidents`} note={`${disaster.snapshot?.affected_building_count ?? '—'} buildings · ${disaster.snapshot?.affected_road_count ?? '—'} roads affected`} extra={`${disaster.snapshot?.available_units ?? '—'} modeled available · ${disaster.snapshot?.dispatched_units ?? '—'} assigned`} />}
    </section>

    <section className="grid gap-4 xl:grid-cols-2">
      {show('traffic') && <article className={panel}><ChartHeading icon={<Route size={13} />} title="Current road congestion" note="Per-road snapshot from the synthetic traffic runtime; no retained traffic history" />{trafficRoads.length ? <BarRows rows={trafficRoads.slice().sort((a, b) => b.congestion_pct - a.congestion_pct).slice(0, 10).map((road) => [road.code, road.congestion_pct, `${format(road.congestion_pct, 1)}% · ${road.congestion_level}`])} color="#2d8d83" /> : <Empty text={trafficAvailable ? traffic.error ?? 'No traffic samples are available. Start the traffic simulation to populate this view.' : city.city?.capabilities?.traffic.reason ?? 'Traffic simulation is not configured for this city.'} />}</article>}
      {show('energy') && <article className={panel}><ChartHeading icon={<Zap size={13} />} title="Energy demand vs supply" note="Retained samples from the selected synthetic simulation run · kW" />{energyHistory.length >= 2 ? <LineChart histories={energyHistory} series={[{ key: 'demand_kw', label: 'Demand', color: '#17776d' }, { key: 'generation_kw', label: 'Generation', color: '#a66b12' }]} /> : <Empty text={energyAvailable ? energy.error ?? 'No historical samples are available for this run.' : city.city?.capabilities?.energy.reason ?? 'Energy simulation is not configured for this city.'} />}</article>}
      {show('water') && <article className={panel}><ChartHeading icon={<Droplets size={13} />} title="Water demand vs distribution" note="Retained samples from the selected synthetic simulation run · m³/h" />{waterHistory.length >= 2 ? <LineChart histories={waterHistory} series={[{ key: 'demand_m3h', label: 'Demand', color: '#17776d' }, { key: 'distributed_m3h', label: 'Distributed', color: '#2d8d83' }]} /> : <Empty text={waterAvailable ? water.error ?? 'No historical samples are available for this run.' : city.city?.capabilities?.water.reason ?? 'Water simulation is not configured for this city.'} />}</article>}
      {show('disaster') && <article className={panel}><ChartHeading icon={<AlertTriangle size={13} />} title="Disaster incidents by type" note="Current synthetic incident snapshot; counts come from the city-scoped incident ledger" />{incidentTypes.length ? <BarRows rows={incidentTypes} color="#2d8d83" /> : <Empty text={disasterAvailable ? disaster.error ?? 'No incident counts are available.' : city.city?.capabilities?.disasters.reason ?? 'Disaster simulation is not configured for this city.'} />}</article>}
      {show('disaster') && <article className={panel}><ChartHeading icon={<Activity size={13} />} title="Active incidents by severity" note="Current live snapshot · counts come from the active incident ledger" />{incidentSeverities.length ? <BarRows rows={incidentSeverities} color="#a66b12" /> : <Empty text={disaster.error ?? 'No severity counts are available from the disaster API.'} />}</article>}
      {show('disaster') && <article className={panel}><ChartHeading icon={<Gauge size={13} />} title="Disaster impact history" note="Retained samples from the current process-local run" />{disasterHistory.length >= 2 ? <LineChart histories={disasterHistory} series={[{ key: 'active_incidents', label: 'Active incidents', color: '#a66b12' }, { key: 'flooded_roads', label: 'Affected roads', color: '#2d8d83' }, { key: 'affected_buildings', label: 'Affected buildings', color: '#17776d' }]} /> : <Empty text={disaster.error ?? 'No historical samples are available. Run a disaster simulation to record impact history.'} />}</article>}
      {show('energy') || show('water') ? <article className={panel}><ChartHeading icon={<Radio size={13} />} title="Infrastructure health and service availability" note="Current status reported by energy assets, water assets and pipelines" />{infrastructure.assets.length ? <><div className="mt-4 grid grid-cols-3 gap-3"><SmallStat label="Operational" value={infrastructure.healthy} /><SmallStat label="Unavailable" value={infrastructure.unavailable} /><SmallStat label="Service availability" value={infrastructure.pct == null ? '—' : `${format(infrastructure.pct, 1)}%`} /></div><BarRows rows={infrastructure.assets.map((asset) => [asset.label, asset.healthy ? 1 : 0, asset.healthy ? 'Operational' : 'Degraded / failed'])} color="#318779" /></> : <Empty text="No live infrastructure status records are available." />}</article> : null}
    </section>
    <p className="text-[9px] leading-5 text-slate-600">Inventory is read from the selected city’s APIs. Module readings are live simulation snapshots. Energy, water and disaster histories are retained in the current backend process for active runs; traffic exposes no historical series, so only current road measurements are charted. No forecasts or archived history are synthesized.</p>
  </div>
}

function MetricCard({ icon, label, value, note, extra }: { icon: ReactNode; label: string; value: string; note: string; extra: string }) { return <article className={panel}><div className="flex items-center justify-between text-slate-500"><span className="text-[9px] font-semibold uppercase tracking-[.13em]">{label}</span>{icon}</div><div className="mt-3 text-lg font-medium tracking-[-.03em] text-white tabular-nums">{value}</div><div className="mt-1 text-[9px] text-slate-400">{note}</div><div className="mt-1 text-[9px] text-slate-600">{extra}</div></article> }
function ChartHeading({ icon, title, note }: { icon: ReactNode; title: string; note: string }) { return <div className="flex items-start gap-2"><span className="mt-0.5 text-teal">{icon}</span><div><h2 className="text-[11px] font-medium text-slate-200">{title}</h2><p className="mt-1 text-[9px] text-slate-600">{note}</p></div></div> }
function Empty({ text }: { text: string }) { return <div className="mt-4 grid min-h-32 place-items-center border border-dashed border-line px-5 text-center text-[10px] leading-5 text-slate-500">{text}</div> }
function SmallStat({ label, value }: { label: string; value: number | string }) { return <div className="border-l border-line pl-3"><div className="text-[9px] uppercase text-slate-600">{label}</div><div className="mt-1 text-sm tabular-nums text-white">{value}</div></div> }
function BarRows({ rows, color }: { rows: [string, number, string?][]; color: string }) { const max = Math.max(1, ...rows.map((row) => row[1])); return <div className="mt-4 max-h-64 space-y-3 overflow-auto">{rows.map(([label, value, detail]) => <div key={label}><div className="mb-1 flex justify-between gap-3 text-[9px] text-slate-400"><span>{label}</span><span>{detail ?? format(value)}</span></div><div className="h-1.5 bg-elevated"><div className="h-full" style={{ width: `${value / max * 100}%`, background: color }} /></div></div>)}</div> }
type HistoryPoint = EnergyHistory | WaterHistory | DisasterHistory
function LineChart({ histories, series }: { histories: HistoryPoint[]; series: { key: string; label: string; color: string }[] }) {
  const width = 480; const height = 150; const left = 12; const right = 468; const top = 12; const bottom = 126
  const values = histories.flatMap((item) => series.map(({ key }) => Number((item as unknown as Record<string, number>)[key] ?? 0)))
  const max = Math.max(1, ...values)
  const lines = series.map((item) => ({ ...item, points: histories.map((point, index) => `${left + index / Math.max(1, histories.length - 1) * (right - left)},${bottom - Number((point as unknown as Record<string, number>)[item.key] ?? 0) / max * (bottom - top)}`).join(' ') }))
  return <div className="mt-3"><div className="mb-2 flex flex-wrap gap-4 text-[9px] text-slate-400">{series.map((item) => <span key={item.key}><i className="mr-1.5 inline-block h-1 w-3" style={{ background: item.color }} />{item.label}</span>)}</div><svg viewBox={`0 0 ${width} ${height}`} className="h-36 w-full" role="img" aria-label={series.map((item) => item.label).join(' and ') + ' historical samples'}><path d={`M${left} ${top}H${right}M${left} ${(top + bottom) / 2}H${right}M${left} ${bottom}H${right}`} stroke="#2a3025" />{lines.map((line) => <polyline key={line.key} points={line.points} fill="none" stroke={line.color} strokeWidth="2" />)}</svg><div className="flex justify-between text-[8px] text-slate-600"><span>{format(histories[0].elapsed_seconds)} simulated seconds</span><span>{format(histories[histories.length - 1].elapsed_seconds)} simulated seconds</span></div></div>
}
