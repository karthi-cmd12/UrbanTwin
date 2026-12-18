import { useEffect, useState } from 'react'
import { Activity, AlertTriangle, Bolt, CircleAlert, Gauge, Play, Pause, RotateCcw, Square, Zap } from 'lucide-react'
import { PageHeading } from '../../components/ui/PageHeading'
import { StatusTag } from '../../components/ui/StatusTag'
import { MetricDisplay } from '../../components/ui/MetricDisplay'
import { cityApi, type EnergyAssetState, type EnergyHistory, type EnergySnapshot } from '../../lib/cityApi'
import { publishEnergy, useEnergySnapshot } from './useEnergySnapshot'
import { useSelectedCity } from '../shared/SelectedCityContext'
import { CapabilityUnavailable } from '../shared/CapabilityUnavailable'

const card = 'border border-line bg-panel p-4 sm:p-5'
const num = (value: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value)

export function EnergyPage() {
  const { cityId, city } = useSelectedCity()
  const available = city?.capabilities?.energy_simulation.status === 'simulated'
  const [demandIntensity, setDemandIntensity] = useState(0.82)
  const [speed, setSpeed] = useState(1)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { snapshot, error: snapshotError, loading } = useEnergySnapshot(available ? cityId : null)
  const selected = snapshot?.assets.find((asset) => asset.id === selectedId) ?? snapshot?.assets[0] ?? null
  const peakDemand = snapshot?.history.reduce((peak, item) => Math.max(peak, item.demand_kw), 0) ?? 0

  useEffect(() => {
    if (!available || !cityId || !snapshot || snapshot.status === 'stopped') return
    const timer = window.setTimeout(() => { void cityApi.configureEnergy(cityId, { demand_intensity: demandIntensity, simulation_speed: speed }).then((value) => publishEnergy(cityId, value)).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Simulation settings could not be applied.')) }, 350)
    return () => window.clearTimeout(timer)
  }, [available, cityId, demandIntensity, speed, snapshot?.status])

  const run = async (operation: () => Promise<EnergySnapshot>) => {
    if (!cityId) return
    setBusy(true); setError(null)
    try { publishEnergy(cityId, await operation()) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Energy action failed.') }
    finally { setBusy(false) }
  }
  const action = (kind: 'pause' | 'resume' | 'stop') => cityId && run(() => cityApi.energyAction(cityId, kind))
  const fail = (asset: EnergyAssetState) => cityId && run(async () => (await cityApi.failEnergyAsset(cityId, asset.id)).snapshot)
  const restore = (asset: EnergyAssetState) => cityId && run(() => cityApi.restoreEnergyAsset(cityId, asset.id))
  const optimize = async () => {
    if (!available || !cityId) return
    setBusy(true); setError(null)
    try { await cityApi.optimizeEnergy(cityId); publishEnergy(cityId, await cityApi.energy(cityId)) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Grid optimization could not be calculated.') }
    finally { setBusy(false) }
  }

  if (city && !available) return <CapabilityUnavailable cityName={city.name} module="Energy" reason={city.capabilities?.energy.reason ?? 'Energy simulation capability is not registered.'} />
  return <div className="space-y-6">
    <PageHeading eyebrow={`Power systems · ${city?.name ?? 'selected city'}${city?.is_simulated ? ' · simulated' : ''}`} title="Energy management" description={`Monitor district demand, distribution capacity, and asset condition using ${city?.name ?? 'the selected city'}’s stored utility assets and sensor links. Simulation values are educational estimates.`} action={<StatusTag tone={snapshot?.distribution_status === 'outage' ? 'amber' : snapshot?.status === 'running' ? 'green' : 'quiet'} dot>{snapshot?.distribution_status === 'outage' ? 'Grid outage' : `${snapshot?.status ?? 'connecting'} · ${snapshot?.distribution_status ?? '—'}`}</StatusTag>} />
    {(error || snapshotError) && <div role="alert" className="flex items-center gap-2 border border-amber/20 bg-amber/[.05] p-3 text-xs text-amber"><CircleAlert size={14} />{error ?? snapshotError}</div>}
    {loading && !snapshot ? <div role="status" className={`${card} text-xs text-slate-400`}>Loading energy simulation state…</div> : snapshot && <>
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <MetricDisplay label="Power demand" value={`${num(snapshot.demand_kw)} kW`} note="Current district load" icon={<Activity size={15} />} />
        <MetricDisplay label="Generation / supply" value={`${num(snapshot.generation_kw)} kW`} note="Supply delivered to the grid" icon={<Zap size={15} />} />
        <MetricDisplay label="Grid utilization" value={`${snapshot.utilization_pct.toFixed(1)}%`} note={`${num(snapshot.available_capacity_kw)} kW available capacity`} icon={<Gauge size={15} />} />
        <MetricDisplay label="Energy consumed" value={`${snapshot.consumption_kwh.toFixed(2)} kWh`} note="Accumulated during this run" icon={<Bolt size={15} />} />
        <MetricDisplay label="Substations online" value={`${snapshot.active_substations} / ${snapshot.assets.filter((asset) => asset.asset_type === 'substation').length}`} note={`${snapshot.overloaded_asset_ids.length} overloaded assets`} icon={<Zap size={15} />} />
      </section>

      <section className="grid gap-4 xl:grid-cols-[1.2fr_.8fr]">
        <article className={card}>
          <div className="flex flex-wrap items-center justify-between gap-3"><div><div className="text-[9px] font-semibold uppercase tracking-[.16em] text-slate-500">Simulation controls</div><h2 className="mt-1 text-sm font-medium text-white">Demand and grid operations</h2></div><div className="flex flex-wrap gap-2">{snapshot.status === 'running' ? <button disabled={busy} onClick={() => void action('pause')} className="button-secondary"><Pause size={13} />Pause</button> : snapshot.status === 'paused' ? <button disabled={busy} onClick={() => void action('resume')} className="button-secondary"><Play size={13} />Resume</button> : <button disabled={busy} onClick={() => cityId && void run(() => cityApi.startEnergy(cityId, demandIntensity, speed))} className="button-primary"><Play size={13} />Start</button>}<button disabled={busy || snapshot.status === 'stopped'} onClick={() => void action('stop')} className="button-secondary"><Square size={12} />Stop</button></div></div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2"><Slider label="Demand intensity" value={demandIntensity} min={0.2} max={2} step={0.05} format={(value) => `${value.toFixed(2)}×`} onChange={setDemandIntensity} /><Slider label="Simulation speed" value={speed} min={0.25} max={8} step={0.25} format={(value) => `${value.toFixed(2)}×`} onChange={setSpeed} /></div>
          <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4"><button disabled={busy || snapshot.grid_interrupted} onClick={() => cityId && void run(() => cityApi.interruptGrid(cityId))} className="button-secondary"><AlertTriangle size={13} />Simulate grid interruption</button><button disabled={busy || !snapshot.grid_interrupted} onClick={() => cityId && void run(() => cityApi.restoreGrid(cityId))} className="button-secondary"><RotateCcw size={13} />Restore grid</button><span className="ml-auto self-center text-[9px] text-slate-600">Tick {snapshot.tick} · {snapshot.elapsed_seconds.toFixed(0)} simulated seconds</span></div>
        </article>
        <article className={card}><div className="flex items-start justify-between gap-3"><div><div className="text-[9px] font-semibold uppercase tracking-[.16em] text-slate-500">Peak demand analysis</div><h2 className="mt-1 text-sm font-medium text-white">Observed run window</h2></div><StatusTag tone="quiet">{snapshot.history.length} samples</StatusTag></div><div className="mt-6 grid grid-cols-2 gap-4"><div><div className="text-[9px] uppercase tracking-wider text-slate-600">Peak demand</div><div className="mt-1 text-xl text-white">{num(peakDemand)} <small className="text-[10px] text-slate-500">kW</small></div></div><div><div className="text-[9px] uppercase tracking-wider text-slate-600">Current vs peak</div><div className="mt-1 text-xl text-acid">{peakDemand ? `${Math.round(snapshot.demand_kw / peakDemand * 100)}%` : '—'}</div></div></div><div className="mt-5 h-2 overflow-hidden bg-elevated"><div className="h-full bg-acid transition-[width]" style={{ width: `${peakDemand ? Math.min(100, snapshot.demand_kw / peakDemand * 100) : 0}%` }} /></div><p className="mt-3 text-[9px] leading-4 text-slate-600">Peak is calculated from samples retained for this simulation session; no historical database readings are represented.</p></article>
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <article className={card}><ChartHeading title="Demand and supply over time" note="kW · simulated samples" /><EnergyLineChart history={snapshot.history} /></article>
        <article className={card}><ChartHeading title="District consumption" note="Accumulated delivered energy · kWh" /><div className="mt-5 space-y-4">{snapshot.districts.map((district) => <div key={district.name}><div className="mb-1.5 flex justify-between text-[10px]"><span className="text-slate-300">{district.name} <span className="text-slate-600">· demand {num(district.demand_kw)} kW</span></span><span className="tabular-nums text-slate-200">{district.consumption_kwh.toFixed(2)} kWh</span></div><div className="h-2 bg-elevated"><div className="h-full bg-teal transition-[width]" style={{ width: `${snapshot.consumption_kwh ? district.consumption_kwh / snapshot.consumption_kwh * 100 : 0}%` }} /></div>{district.unserved_kw > 0 && <div className="mt-1 text-[9px] text-amber">Unserved demand · {num(district.unserved_kw)} kW</div>}</div>)}</div></article>
      </section>

      <section className="grid gap-4 xl:grid-cols-[1.1fr_.9fr]">
        <article className={card}><div className="flex flex-wrap items-center justify-between gap-3"><ChartHeading title="Grid asset monitoring" note="Capacity and live modeled loading" /><button disabled={busy} onClick={() => void optimize()} className="button-primary"><Activity size={13} />Recommend load balance</button></div><div className="mt-4 space-y-3">{snapshot.assets.map((asset) => <AssetRow key={asset.id} asset={asset} selected={selected?.id === asset.id} busy={busy} onSelect={() => setSelectedId(asset.id)} onFail={() => void fail(asset)} onRestore={() => void restore(asset)} />)}</div></article>
        <article className={card}><div className="text-[9px] font-semibold uppercase tracking-[.16em] text-slate-500">Transformer utilization</div><h2 className="mt-1 text-sm font-medium text-white">Current vs recommended</h2><div className="mt-4 space-y-4">{snapshot.assets.filter((asset) => asset.asset_type === 'transformer').map((asset) => { const recommended = snapshot.optimization?.after_utilization_pct[asset.id]; return <div key={asset.id}><div className="mb-1 flex justify-between text-[10px]"><span className="text-slate-300">{asset.name}</span><span className={asset.overloaded ? 'text-amber' : 'text-slate-400'}>{asset.utilization_pct.toFixed(1)}%{recommended != null && <span className="ml-2 text-teal">→ {recommended.toFixed(1)}%</span>}</span></div><div className="relative h-2 bg-elevated"><div className={`h-full ${asset.overloaded ? 'bg-amber' : 'bg-acid'}`} style={{ width: `${Math.min(100, asset.utilization_pct)}%` }} />{recommended != null && <span className="absolute -top-1 h-4 w-px bg-teal" style={{ left: `${Math.min(100, recommended)}%` }} />}</div><div className="mt-1 flex justify-between text-[9px] text-slate-600"><span>{num(asset.current_load_kw)} kW loaded</span><span>{num(asset.capacity_kw)} kW capacity</span></div></div> })}</div>{snapshot.optimization && <div className="mt-4 border-t border-line pt-3"><div className="text-[10px] font-medium text-teal">Recommendation only · simulation unchanged</div><div className="mt-1 text-[10px] text-slate-300">Proposed redistribution · {num(snapshot.optimization.transfer_kw)} kW</div>{snapshot.optimization.transfers.length ? snapshot.optimization.transfers.map((transfer) => <div key={`${transfer.from_asset_id}-${transfer.to_asset_id}`} className="mt-1 text-[9px] text-slate-400">{snapshot.assets.find((item) => item.id === transfer.from_asset_id)?.name ?? 'Transformer'} → {snapshot.assets.find((item) => item.id === transfer.to_asset_id)?.name ?? 'Transformer'} · {num(transfer.amount_kw)} kW</div>) : <div className="mt-1 text-[9px] text-slate-500">No redistribution is needed for the current loading.</div>}<p className="mt-2 text-[9px] leading-4 text-slate-500">{snapshot.optimization.explanation}</p><div className="mt-2 text-[9px] text-slate-400">Overload reduction: {num(snapshot.optimization.overload_reduction_kw)} kW · Unserved after balancing: {num(snapshot.optimization.remaining_unserved_kw)} kW · Utilization imbalance {snapshot.optimization.imbalance_before_pct.toFixed(1)}% → {snapshot.optimization.imbalance_after_pct.toFixed(1)}%</div></div>}</article>
      </section>

      {selected && <section className="grid gap-4 lg:grid-cols-[.7fr_1.3fr]"><article className={`${card} flex flex-wrap items-start justify-between gap-4`}><div><div className="text-[9px] font-semibold uppercase tracking-[.16em] text-slate-500">Selected asset · {selected.asset_type}</div><h2 className="mt-1 text-base font-medium text-white">{selected.name}</h2><div className="mt-1 font-mono text-[9px] text-slate-500">{selected.code} · {selected.x}, {selected.y} m</div><div className="mt-3 flex gap-2"><StatusTag tone={selected.health === 'failed' ? 'amber' : selected.health === 'overloaded' ? 'amber' : 'green'}>{selected.health}</StatusTag><StatusTag tone="quiet">{selected.voltage_kv} kV</StatusTag></div></div><button disabled={busy} onClick={() => selected.operational_status === 'failed' ? void restore(selected) : void fail(selected)} className={selected.operational_status === 'failed' ? 'button-primary' : 'button-secondary'}>{selected.operational_status === 'failed' ? <><RotateCcw size={13} />Restore asset</> : <><AlertTriangle size={13} />Simulate failure</>}</button></article><article className={card}><div className="text-[9px] font-semibold uppercase tracking-[.16em] text-slate-500">Operational detail</div><div className="mt-3 grid gap-3 sm:grid-cols-4"><Detail label="Current load" value={`${num(selected.current_load_kw)} kW`} /><Detail label="Rated capacity" value={`${num(selected.capacity_kw)} kW`} /><Detail label="Utilization" value={`${selected.utilization_pct.toFixed(1)}%`} /><Detail label="Linked sensors" value={selected.sensor_ids.length ? selected.sensor_ids.join(', ') : 'No linked sensor'} /></div><div className="mt-3 text-[9px] text-slate-600">Database status: {selected.recorded_status} · Simulation condition: {selected.operational_status}</div></article></section>}
      {snapshot.affected_districts.length > 0 && <div className="border border-amber/20 bg-amber/[.04] p-3 text-[10px] text-amber"><AlertTriangle size={13} className="mr-2 inline" />Affected districts: {snapshot.affected_districts.join(', ')}. Restore failed grid infrastructure to recover supply.</div>}
      <p className="text-[9px] leading-4 text-slate-600">{snapshot.model_note}</p>
    </>}
  </div>
}

function Slider({ label, value, min, max, step, format, onChange }: { label: string; value: number; min: number; max: number; step: number; format: (value: number) => string; onChange: (value: number) => void }) {
  return <label className="text-[10px] text-slate-400">{label}<span className="float-right text-white">{format(value)}</span><input className="mt-2 w-full accent-acid" type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} /></label>
}
function ChartHeading({ title, note }: { title: string; note: string }) { return <div><div className="text-[9px] font-semibold uppercase tracking-[.16em] text-slate-500">{title}</div><div className="mt-1 text-[9px] text-slate-600">{note}</div></div> }
function EnergyLineChart({ history }: { history: EnergyHistory[] }) {
  if (history.length < 2) return <div className="mt-4 grid h-[150px] place-items-center border border-dashed border-line text-[10px] text-slate-500">Start simulation to build a demand and supply trend.</div>
  const values = history.flatMap((item) => [item.demand_kw, item.generation_kw]); const low = Math.min(...values) * 0.9; const high = Math.max(...values) * 1.05 || 1
  const point = (value: number, index: number) => `${12 + index / (history.length - 1) * 456},${126 - (value - low) / (high - low || 1) * 112}`
  const demand = history.map((item, index) => point(item.demand_kw, index)).join(' '); const supply = history.map((item, index) => point(item.generation_kw, index)).join(' ')
  return <div className="mt-3"><div className="mb-2 flex gap-4 text-[9px] text-slate-400"><span><i className="mr-1.5 inline-block h-1 w-3 bg-acid" />Demand</span><span><i className="mr-1.5 inline-block h-1 w-3 bg-teal" />Supply</span></div><svg viewBox="0 0 480 140" className="h-[142px] w-full" role="img" aria-label="Energy demand and supply over simulation time"><path d="M12 14H468M12 70H468M12 126H468" stroke="#2a3025" strokeWidth="1" /><polyline points={demand} fill="none" stroke="#17776d" strokeWidth="2" /><polyline points={supply} fill="none" stroke="#318779" strokeWidth="2" /></svg><div className="flex justify-between text-[8px] text-slate-600"><span>Earlier simulated time</span><span>Latest</span></div></div>
}
function AssetRow({ asset, selected, busy, onSelect, onFail, onRestore }: { asset: EnergyAssetState; selected: boolean; busy: boolean; onSelect: () => void; onFail: () => void; onRestore: () => void }) {
  return <div className={`flex flex-wrap items-center gap-3 border px-3 py-3 transition-colors ${selected ? 'border-acid/30 bg-acid/[.035]' : 'border-line hover:border-line/80'}`}><button onClick={onSelect} className="min-w-[150px] flex-1 text-left"><span className="block text-[11px] text-slate-200">{asset.name}</span><span className="mt-1 block text-[9px] text-slate-600">{asset.code} · {asset.asset_type}</span></button><div className="text-right"><div className="text-[10px] tabular-nums text-slate-200">{num(asset.current_load_kw)} / {num(asset.capacity_kw)} kW</div><div className={`mt-1 text-[9px] capitalize ${asset.health === 'nominal' ? 'text-teal' : 'text-amber'}`}>{asset.health} · {asset.utilization_pct.toFixed(0)}%</div></div><StatusTag tone={asset.operational_status === 'operational' ? 'green' : 'amber'}>{asset.operational_status}</StatusTag><button disabled={busy} onClick={asset.operational_status === 'failed' ? onRestore : onFail} className="text-[9px] text-acid hover:text-white disabled:opacity-50">{asset.operational_status === 'failed' ? 'Restore' : 'Fail'}</button></div>
}
function Detail({ label, value }: { label: string; value: string }) { return <div><div className="text-[9px] uppercase tracking-wider text-slate-600">{label}</div><div className="mt-1 break-words text-[10px] text-slate-200">{value}</div></div> }
