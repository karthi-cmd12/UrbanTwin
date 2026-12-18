import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Activity, AlertTriangle, CircleAlert, Droplets, Gauge, Pause, Play, RotateCcw, ShieldAlert, Square, Waves } from 'lucide-react'
import { PageHeading } from '../../components/ui/PageHeading'
import { StatusTag } from '../../components/ui/StatusTag'
import { MetricDisplay } from '../../components/ui/MetricDisplay'
import { cityApi, type WaterHistory, type WaterPipeline, type WaterSnapshot } from '../../lib/cityApi'
import { publishWater, useWaterSnapshot } from './useWaterSnapshot'
import { useSelectedCity } from '../shared/SelectedCityContext'
import { CapabilityUnavailable } from '../shared/CapabilityUnavailable'

const card = 'border border-line bg-panel p-4 sm:p-5'
const n = (value: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value)

export function WaterPage() {
  const { cityId, city } = useSelectedCity()
  const available = city?.capabilities?.water_simulation.status === 'simulated'
  const [demand, setDemand] = useState(0.88)
  const [speed, setSpeed] = useState(1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selectedPipeline, setSelectedPipeline] = useState<string | null>(null)
  const { snapshot, error: snapshotError, loading } = useWaterSnapshot(available ? cityId : null)

  useEffect(() => {
    if (!available || !cityId || !snapshot || snapshot.status === 'stopped') return
    const timer = window.setTimeout(() => {
      void cityApi.configureWater(cityId, { demand_intensity: demand, simulation_speed: speed })
        .then((value) => publishWater(cityId, value))
        .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Simulation settings could not be applied.'))
    }, 350)
    return () => window.clearTimeout(timer)
  }, [available, cityId, demand, speed, snapshot?.status])

  const run = async (operation: () => Promise<WaterSnapshot>) => {
    if (!cityId) return
    setBusy(true); setError(null)
    try { publishWater(cityId, await operation()) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Water operation failed.') }
    finally { setBusy(false) }
  }
  const selected = snapshot?.pipelines.find((item) => item.id === selectedPipeline) ?? snapshot?.pipelines[0] ?? null
  const act = (action: 'pause' | 'resume' | 'stop') => cityId && run(() => cityApi.waterAction(cityId, action))
  const optimize = async () => {
    if (!available || !cityId) return
    setBusy(true); setError(null)
    try { await cityApi.optimizeWater(cityId); publishWater(cityId, await cityApi.water(cityId)) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Distribution recommendation failed.') }
    finally { setBusy(false) }
  }
  const operation = async (fn: (cityId: string, assetId: string) => Promise<unknown>, id: string) => {
    if (!cityId) return
    setBusy(true); setError(null)
    try {
      const result = await fn(cityId, id) as { snapshot?: WaterSnapshot }
      if (result.snapshot) publishWater(cityId, result.snapshot)
      else publishWater(cityId, result as WaterSnapshot)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Water operation failed.') }
    finally { setBusy(false) }
  }
  const pipeAction = async (action: 'leak' | 'isolate' | 'repair' | 'failure', pipe: WaterPipeline) => {
    if (!cityId) return
    setBusy(true); setError(null)
    try {
      if (action === 'leak') publishWater(cityId, (await cityApi.waterLeak(cityId, pipe.id, 'high')).snapshot)
      if (action === 'isolate') publishWater(cityId, (await cityApi.isolateWaterPipeline(cityId, pipe.id)).snapshot)
      if (action === 'repair') publishWater(cityId, (await cityApi.repairWaterPipeline(cityId, pipe.id)).snapshot)
      if (action === 'failure') publishWater(cityId, await cityApi.failWaterPipeline(cityId, pipe.id))
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Pipeline operation failed.') }
    finally { setBusy(false) }
  }

  if (city && !available) return <CapabilityUnavailable cityName={city.name} module="Water" reason={city.capabilities?.water.reason ?? 'Water simulation capability is not registered.'} />
  return <div className="space-y-6">
    <PageHeading eyebrow={`Water systems · ${city?.name ?? 'selected city'}${city?.is_simulated ? ' · simulated' : ''}`} title="Water management" description={`Monitor modeled treatment, storage, and district delivery using ${city?.name ?? 'the selected city'}’s stored water assets and linked sensor inventory.`} action={<StatusTag tone={snapshot?.distribution_status === 'outage' ? 'amber' : snapshot?.status === 'running' ? 'green' : 'quiet'} dot>{snapshot?.distribution_status === 'outage' ? 'Supply outage' : `${snapshot?.status ?? 'connecting'} · ${snapshot?.distribution_status ?? '—'}`}</StatusTag>} />
    {(error || snapshotError) && <div role="alert" className="flex items-center gap-2 border border-amber/20 bg-amber/[.05] p-3 text-xs text-amber"><CircleAlert size={14} />{error ?? snapshotError}</div>}
    {loading && !snapshot ? <div role="status" className={`${card} text-xs text-slate-400`}>Loading modeled water network…</div> : snapshot && <>
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <MetricDisplay label="District demand" value={`${n(snapshot.demand_m3h)} m³/h`} note="Modeled current requirement" icon={<Activity size={15} />} />
        <MetricDisplay label="Delivered" value={`${n(snapshot.distributed_m3h)} m³/h`} note={`${n(snapshot.unserved_m3h)} m³/h currently unserved`} icon={<Droplets size={15} />} />
        <MetricDisplay label="Reservoir" value={`${snapshot.reservoir_pct.toFixed(1)}%`} note={`${n(snapshot.reservoir_level_m3)} / ${n(snapshot.reservoir_capacity_m3)} m³`} icon={<Waves size={15} />} />
        <MetricDisplay label="Network loss" value={`${snapshot.water_loss_pct.toFixed(1)}%`} note={`${snapshot.water_loss_m3h.toFixed(1)} m³/h modeled leakage`} icon={<Gauge size={15} />} />
        <MetricDisplay label="Water assets" value={`${snapshot.assets.filter((item) => item.operational_status === 'operational').length} / ${snapshot.assets.length}`} note={`${snapshot.alerts.length} detected pipeline alerts`} icon={<ShieldAlert size={15} />} />
      </section>

      <section className="grid gap-4 xl:grid-cols-[1.15fr_.85fr]">
        <article className={card}>
          <div className="flex flex-wrap items-center justify-between gap-3"><div><Eyebrow>Simulation controls</Eyebrow><h2 className="mt-1 text-sm font-medium text-white">Demand and network operations</h2></div><div className="flex gap-2">{snapshot.status === 'running' ? <button disabled={busy} onClick={() => void act('pause')} className="button-secondary"><Pause size={13} />Pause</button> : snapshot.status === 'paused' ? <button disabled={busy} onClick={() => void act('resume')} className="button-secondary"><Play size={13} />Resume</button> : <button disabled={busy} onClick={() => cityId && void run(() => cityApi.startWater(cityId, demand, speed))} className="button-primary"><Play size={13} />Start</button>}<button disabled={busy || snapshot.status === 'stopped'} onClick={() => void act('stop')} className="button-secondary"><Square size={12} />Stop</button></div></div>
          <div className="mt-5 grid gap-4 sm:grid-cols-2"><Slider label="Demand intensity" value={demand} min={0.2} max={2} step={0.05} format={(value) => `${value.toFixed(2)}×`} onChange={setDemand} /><Slider label="Simulation speed" value={speed} min={0.25} max={8} step={0.25} format={(value) => `${value.toFixed(2)}×`} onChange={setSpeed} /></div>
          <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4"><button disabled={busy || snapshot.grid_interrupted} onClick={() => cityId && void run(() => cityApi.interruptWaterGrid(cityId))} className="button-secondary"><AlertTriangle size={13} />Interrupt power</button><button disabled={busy || !snapshot.grid_interrupted} onClick={() => cityId && void run(() => cityApi.restoreWaterGrid(cityId))} className="button-secondary"><RotateCcw size={13} />Restore power</button><span className="ml-auto self-center text-[9px] text-slate-600">Tick {snapshot.tick} · {snapshot.elapsed_seconds.toFixed(0)} s modeled</span></div>
        </article>
        <article className={card}><div className="flex items-start justify-between gap-3"><div><Eyebrow>Reservoir balance</Eyebrow><h2 className="mt-1 text-sm font-medium text-white">Storage and treatment</h2></div><StatusTag tone={snapshot.reservoir_pct < 20 ? 'amber' : 'green'}>{snapshot.reservoir_pct.toFixed(0)}% full</StatusTag></div>
          <div className="mt-5"><div className="mb-2 flex justify-between text-[10px] text-slate-400"><span>Stored volume</span><span>{n(snapshot.reservoir_level_m3)} / {n(snapshot.reservoir_capacity_m3)} m³</span></div><div className="h-2 overflow-hidden bg-elevated"><div className="h-full bg-teal transition-[width]" style={{ width: `${Math.min(100, snapshot.reservoir_pct)}%` }} /></div></div>
          <div className="mt-5 grid grid-cols-2 gap-4"><Detail label="Treatment output" value={`${n(snapshot.treated_supply_m3h)} / ${n(snapshot.treatment_capacity_m3h)} m³/h`} /><Detail label="Pump loading" value={`${n(snapshot.pump_flow_m3h)} / ${n(snapshot.pump_capacity_m3h)} m³/h`} /><Detail label="Reservoir inflow" value={`${n(snapshot.mass_balance.reservoir_inflow_m3h)} m³/h`} /><Detail label="Reservoir withdrawal" value={`${n(snapshot.mass_balance.reservoir_withdrawal_m3h)} m³/h`} /></div>
        </article>
      </section>

      <section className="grid gap-4 xl:grid-cols-2"><article className={card}><ChartHeading title="Demand, delivery and loss" note="m³/h · modeled samples retained for this run" /><WaterChart history={snapshot.history} metric="flow" /></article><article className={card}><ChartHeading title="Reservoir level" note="m³ · current simulation session" /><WaterChart history={snapshot.history} metric="reservoir" /></article></section>

      <section className="grid gap-4 xl:grid-cols-[1.05fr_.95fr]">
        <article className={card}><div className="flex flex-wrap items-center justify-between gap-3"><div><Eyebrow>District distribution</Eyebrow><h2 className="mt-1 text-sm font-medium text-white">Demand and supplied volume</h2></div><button disabled={busy} onClick={() => void optimize()} className="button-primary"><Activity size={13} />Recommend distribution</button></div>
          <div className="mt-4 space-y-4">{snapshot.districts.map((district) => <div key={district.name}><div className="mb-1.5 flex justify-between gap-3 text-[10px]"><span className="text-slate-300">{district.name} District</span><span className="tabular-nums text-slate-300">{n(district.distributed_m3h)} / {n(district.demand_m3h)} m³/h</span></div><div className="relative h-2 bg-elevated"><div className="h-full bg-teal transition-[width]" style={{ width: `${district.demand_m3h ? Math.min(100, district.distributed_m3h / district.demand_m3h * 100) : 0}%` }} /></div><div className="mt-1 flex justify-between text-[9px] text-slate-600"><span>{n(district.consumption_m3)} m³ accumulated</span><span>{district.unserved_m3h > 0 ? `${n(district.unserved_m3h)} m³/h unserved` : 'Demand served'}</span></div></div>)}</div>
          {snapshot.optimization && <div className="mt-4 border-t border-line pt-3"><div className="text-[10px] font-medium text-teal">Recommendation only · live distribution unchanged</div><div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">{snapshot.districts.map((district) => <div key={district.name} className="border border-line p-2"><div className="text-[9px] text-slate-500">{district.name}</div><div className="mt-1 text-[10px] text-slate-300">{n(snapshot.optimization?.current_distribution_m3h[district.name] ?? 0)} → {n(snapshot.optimization?.recommended_distribution_m3h[district.name] ?? 0)} m³/h</div></div>)}</div><div className="mt-2 text-[9px] leading-4 text-slate-500">Reallocated: {n(snapshot.optimization.reallocated_m3h)} m³/h · loss reduction: {n(snapshot.optimization.water_loss_reduction_m3h)} m³/h · remaining unserved: {n(snapshot.optimization.remaining_unserved_m3h)} m³/h</div><p className="mt-2 text-[9px] leading-4 text-slate-600">{snapshot.optimization.explanation}</p></div>}
        </article>
        <article className={card}><div className="flex items-start justify-between gap-3"><div><Eyebrow>Water infrastructure</Eyebrow><h2 className="mt-1 text-sm font-medium text-white">Stored treatment, reservoir and pump assets</h2></div><StatusTag tone="quiet">Source records retained</StatusTag></div><div className="mt-4 space-y-3">{snapshot.assets.map((asset) => <div key={asset.id} className="flex flex-wrap items-center gap-3 border border-line px-3 py-3"><div className="min-w-[130px] flex-1"><div className="text-[10px] text-slate-200">{asset.name}</div><div className="mt-1 font-mono text-[9px] text-slate-600">{asset.code} · {asset.sensor_codes.length ? asset.sensor_codes.join(', ') : 'No linked sensors'}</div></div><div className="text-right text-[9px] text-slate-400">{asset.asset_type === 'reservoir' ? `${n(asset.current_load)} / ${n(asset.capacity)} m³` : `${n(asset.current_load)} / ${n(asset.capacity)} m³/h`}<div className="mt-1">{asset.utilization_pct.toFixed(1)}% loaded</div></div><StatusTag tone={asset.operational_status === 'operational' ? 'green' : 'amber'}>{asset.operational_status}</StatusTag><button disabled={busy} onClick={() => void operation(asset.operational_status === 'failed' ? cityApi.restoreWaterAsset : async (id, assetId) => (await cityApi.failWaterAsset(id, assetId)).snapshot, asset.id)} className="text-[9px] text-acid hover:text-white disabled:opacity-50">{asset.operational_status === 'failed' ? 'Restore' : 'Simulate failure'}</button></div>)}</div></article>
      </section>

      <section className="grid gap-4 xl:grid-cols-[1.2fr_.8fr]"><article className={card}><div className="flex items-start justify-between gap-3"><div><Eyebrow>Modeled pipeline network</Eyebrow><h2 className="mt-1 text-sm font-medium text-white">Flow, pressure and network interventions</h2></div><StatusTag tone={snapshot.pipeline_network_health === 'normal' ? 'green' : 'amber'}>{snapshot.pipeline_network_health}</StatusTag></div>
          <div className="mt-4 space-y-2">{snapshot.pipelines.map((pipe) => <button key={pipe.id} onClick={() => setSelectedPipeline(pipe.id)} className={`flex w-full flex-wrap items-center gap-3 border px-3 py-2.5 text-left transition-colors ${selected?.id === pipe.id ? 'border-acid/35 bg-acid/[.035]' : 'border-line hover:border-line/80'}`}><span className={`h-2 w-2 rounded-full ${pipe.operational_status === 'normal' ? 'bg-teal' : pipe.operational_status === 'leaking' || pipe.operational_status === 'failed' ? 'bg-amber' : 'bg-slate-500'}`} /><span className="min-w-[140px] flex-1"><span className="block text-[10px] text-slate-200">{pipe.name}</span><span className="mt-1 block font-mono text-[9px] text-slate-600">{pipe.code} · {pipe.start_node} → {pipe.end_node}</span></span><span className="text-right text-[9px] tabular-nums text-slate-400">{n(pipe.flow_m3h)} / {n(pipe.capacity_m3h)} m³/h<div className="mt-1">{pipe.pressure_bar.toFixed(1)} bar · loss {pipe.leakage_pct.toFixed(1)}%</div></span><StatusTag tone={pipe.operational_status === 'normal' ? 'green' : 'amber'}>{pipe.operational_status}</StatusTag></button>)}</div>
        </article>
        <article className={card}><Eyebrow>Pipeline intervention</Eyebrow><h2 className="mt-1 text-sm font-medium text-white">{selected?.name ?? 'Select a pipeline'}</h2>{selected ? <><div className="mt-1 font-mono text-[9px] text-slate-600">{selected.code} · {selected.length_m.toFixed(0)} m · max {n(selected.capacity_m3h)} m³/h</div><div className="mt-4 grid grid-cols-2 gap-3"><Detail label="Operational status" value={selected.operational_status} /><Detail label="Affected districts" value={selected.affected_districts.join(', ') || 'No active flow impact'} /><Detail label="Flow direction" value={selected.flow_direction.replace('_', ' ')} /><Detail label="Current pressure" value={`${selected.pressure_bar.toFixed(2)} bar`} /></div><div className="mt-4 grid grid-cols-2 gap-2"><button disabled={busy || selected.operational_status === 'leaking'} onClick={() => void pipeAction('leak', selected)} className="button-secondary">Simulate leak</button><button disabled={busy || selected.operational_status === 'isolated'} onClick={() => void pipeAction('isolate', selected)} className="button-secondary">Isolate segment</button><button disabled={busy || selected.operational_status === 'failed'} onClick={() => void pipeAction('failure', selected)} className="button-secondary">Fail segment</button><button disabled={busy || selected.operational_status === 'normal'} onClick={() => void pipeAction('repair', selected)} className="button-primary"><RotateCcw size={12} />Repair / reopen</button></div></> : <div className="mt-4 text-[10px] text-slate-500">Choose a network segment to inspect its state and available actions.</div>}</article></section>

      <section className="grid gap-4 xl:grid-cols-[.8fr_1.2fr]"><article className={card}><Eyebrow>Water balance check</Eyebrow><h2 className="mt-1 text-sm font-medium text-white">Current modeled flow accounting</h2><div className="mt-4 grid grid-cols-2 gap-4"><Detail label="Treatment output" value={`${n(snapshot.mass_balance.treated_m3h)} m³/h`} /><Detail label="Storage change" value={`${snapshot.mass_balance.reservoir_change_m3h.toFixed(1)} m³/h`} /><Detail label="Distributed plus loss" value={`${n(snapshot.mass_balance.distributed_plus_loss_m3h)} m³/h`} /><Detail label="Demand accounted" value={`${n(snapshot.mass_balance.demand_accounted_m3h)} m³/h`} /></div></article><article className={card}><div className="flex items-center justify-between"><div><Eyebrow>Infrastructure alerts</Eyebrow><h2 className="mt-1 text-sm font-medium text-white">Detected network conditions</h2></div><StatusTag tone={snapshot.alerts.length ? 'amber' : 'green'}>{snapshot.alerts.length} alerts</StatusTag></div>{snapshot.alerts.length ? <div className="mt-3 space-y-2">{snapshot.alerts.map((alert) => <div key={alert.pipeline_id} className="border border-amber/20 bg-amber/[.04] p-3"><div className="flex items-center gap-2 text-[10px] text-amber"><AlertTriangle size={12} />{alert.pipeline_code} · {alert.severity} leakage</div><p className="mt-1 text-[9px] leading-4 text-slate-400">{alert.message} Impacted districts: {alert.affected_districts.join(', ') || 'none currently'}</p></div>)}</div> : <div className="mt-4 border border-dashed border-line p-4 text-[10px] text-slate-500">No modeled pipeline leaks are currently above the detection threshold.</div>}</article></section>
      {snapshot.affected_districts.length > 0 && <div className="border border-amber/20 bg-amber/[.04] p-3 text-[10px] text-amber"><AlertTriangle size={13} className="mr-2 inline" />Unserved districts: {snapshot.affected_districts.join(', ')}. Restore supply assets or network segments to recover modeled delivery.</div>}
      <p className="text-[9px] leading-4 text-slate-600">{snapshot.model_note} Simulation conditions remain in the backend process and do not write status changes to stored utility assets.</p>
    </>}
  </div>
}

function Eyebrow({ children }: { children: ReactNode }) { return <div className="text-[9px] font-semibold uppercase tracking-[.16em] text-slate-500">{children}</div> }
function Detail({ label, value }: { label: string; value: string }) { return <div><div className="text-[9px] uppercase tracking-wider text-slate-600">{label}</div><div className="mt-1 break-words text-[10px] text-slate-200">{value}</div></div> }
function Slider({ label, value, min, max, step, format, onChange }: { label: string; value: number; min: number; max: number; step: number; format: (value: number) => string; onChange: (value: number) => void }) { return <label className="text-[10px] text-slate-400">{label}<span className="float-right text-white">{format(value)}</span><input className="mt-2 w-full accent-acid" type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} /></label> }
function ChartHeading({ title, note }: { title: string; note: string }) { return <div><Eyebrow>{title}</Eyebrow><div className="mt-1 text-[9px] text-slate-600">{note}</div></div> }
function WaterChart({ history, metric }: { history: WaterHistory[]; metric: 'flow' | 'reservoir' }) {
  if (history.length < 2) return <div className="mt-4 grid h-[145px] place-items-center border border-dashed border-line text-[10px] text-slate-500">Start simulation to build a trend from modeled samples.</div>
  const values = metric === 'flow' ? history.flatMap((item) => [item.demand_m3h, item.distributed_m3h, item.leakage_m3h]) : history.map((item) => item.reservoir_level_m3)
  const low = metric === 'reservoir' ? 0 : Math.min(...values) * 0.9; const high = Math.max(...values) * 1.08 || 1
  const line = (get: (item: WaterHistory) => number) => history.map((item, index) => `${12 + index / (history.length - 1) * 456},${126 - (get(item) - low) / (high - low || 1) * 112}`).join(' ')
  return <div className="mt-3"><div className="mb-2 flex gap-4 text-[9px] text-slate-400">{metric === 'flow' ? <><span><i className="mr-1.5 inline-block h-1 w-3 bg-acid" />Demand</span><span><i className="mr-1.5 inline-block h-1 w-3 bg-teal" />Delivered</span><span><i className="mr-1.5 inline-block h-1 w-3 bg-amber" />Loss</span></> : <span><i className="mr-1.5 inline-block h-1 w-3 bg-teal" />Stored volume</span>}</div><svg viewBox="0 0 480 140" className="h-[142px] w-full" role="img" aria-label={metric === 'flow' ? 'Water demand, delivery and network loss trend' : 'Water reservoir volume trend'}><path d="M12 14H468M12 70H468M12 126H468" stroke="#2a3025" strokeWidth="1" />{metric === 'flow' ? <><polyline points={line((item) => item.demand_m3h)} fill="none" stroke="#17776d" strokeWidth="2" /><polyline points={line((item) => item.distributed_m3h)} fill="none" stroke="#318779" strokeWidth="2" /><polyline points={line((item) => item.leakage_m3h)} fill="none" stroke="#a66b12" strokeWidth="1.5" /></> : <polyline points={line((item) => item.reservoir_level_m3)} fill="none" stroke="#318779" strokeWidth="2" />}</svg><div className="flex justify-between text-[8px] text-slate-600"><span>Earlier simulated time</span><span>Latest</span></div></div>
}
