import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity, AlertTriangle, ArrowRight, BarChart3, Building2, CircleAlert, Database, MapPinned,
  Droplets, Gauge, Layers3, Radio, RefreshCw, Route, ShieldAlert, Zap,
} from 'lucide-react'
import { PageHeading } from '../../components/ui/PageHeading'
import { LoadingState } from '../../components/ui/LoadingState'
import { StatusTag } from '../../components/ui/StatusTag'
import { cityApi, type CityMap, type Dashboard, type UtilityAsset } from '../../lib/cityApi'
import { CityFootprint } from '../overview/OverviewPage'
import { useSelectedCity } from '../shared/SelectedCityContext'

export type ModuleId = 'traffic' | 'energy' | 'water' | 'disaster' | 'analytics' | 'scenarios'

const definitions: Record<ModuleId, { title: string; eyebrow: string; description: string; icon: typeof Activity }> = {
  traffic: { title: 'Traffic intelligence', eyebrow: 'Mobility systems', description: 'Inspect the modeled street network and signal locations. Traffic measurements, vehicle movement, congestion, and routing are not implemented.', icon: Activity },
  energy: { title: 'Energy infrastructure', eyebrow: 'Power systems', description: 'Review provisioned electricity assets in the city model. Consumption, capacity, load, and outage monitoring are not implemented.', icon: Zap },
  water: { title: 'Water infrastructure', eyebrow: 'Water systems', description: 'Review modeled treatment, storage, and pump assets. Flow, consumption, levels, and leak monitoring are not implemented.', icon: Droplets },
  disaster: { title: 'Disaster workspace', eyebrow: 'Resilience planning', description: 'A city map is available for context. Hazard scenarios, impact calculations, and emergency operations are not implemented.', icon: AlertTriangle },
  analytics: { title: 'City analytics', eyebrow: 'Urban intelligence', description: 'Explore current inventory derived from the selected city API. Historical trends, forecasts, and predictive insights are not available.', icon: BarChart3 },
  scenarios: { title: 'Scenario manager', eyebrow: 'Planning workspace', description: 'Scenario creation, saved runs, and before-and-after comparisons require a scenario service that is not yet implemented.', icon: Layers3 },
}

function useCitySnapshot(cityId: string | null) {
  const [data, setData] = useState<{ dashboard: Dashboard; map: CityMap } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    setLoading(true)
    setError(null)
    if (!cityId) { setData(null); setLoading(false); return () => { active = false } }
    Promise.all([cityApi.dashboard(cityId), cityApi.map(cityId)]).then(([dashboard, map]) => {
      return { dashboard, map }
    }).then((result) => { if (active) setData(result) })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : 'City data could not be loaded.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [attempt, cityId])

  return { data, loading, error, retry: () => setAttempt((value) => value + 1) }
}

function EmptyPanel({ title, detail, icon: Icon = Database }: { title: string; detail: string; icon?: typeof Activity }) {
  return <div className="flex items-start gap-3 border border-dashed border-line bg-white/[.015] px-4 py-4"><Icon size={15} className="mt-0.5 shrink-0 text-slate-500" /><div><div className="text-[11px] font-medium text-slate-300">{title}</div><p className="mt-1 text-[10px] leading-5 text-slate-500">{detail}</p></div></div>
}

function Metric({ label, value, note }: { label: string; value: string | number; note?: string }) {
  return <div className="border-l border-line pl-4"><div className="text-[9px] font-semibold uppercase tracking-[.13em] text-slate-500">{label}</div><div className="mt-2 text-2xl font-medium tracking-[-.04em] text-white tabular-nums">{value}</div>{note && <div className="mt-1 text-[9px] text-slate-600">{note}</div>}</div>
}

function AssetInventory({ assets, type }: { assets: UtilityAsset[]; type: 'electricity' | 'water' }) {
  const selected = assets.filter((asset) => type === 'electricity'
    ? asset.asset_type === 'substation' || asset.asset_type === 'transformer'
    : asset.asset_type === 'water_treatment' || asset.asset_type === 'reservoir' || asset.asset_type === 'pump_station')
  const label = (value: string) => value.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
  return <div className="divide-y divide-line/80">{selected.map((asset) => <div key={asset.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div className="flex min-w-0 items-center gap-3"><span className={`grid h-8 w-8 place-items-center border border-line ${type === 'electricity' ? 'text-amber' : 'text-teal'}`}>{type === 'electricity' ? <Zap size={14} /> : <Droplets size={14} />}</span><div className="min-w-0"><div className="truncate text-[11px] text-slate-200">{asset.name}</div><div className="mt-1 font-mono text-[9px] text-slate-600">{asset.code} · {label(asset.asset_type)}</div></div></div><StatusTag tone="quiet">Model status · {asset.status}</StatusTag></div>)}</div>
}

function TrafficPage({ dashboard, map }: { dashboard: Dashboard; map: CityMap }) {
  const signals = map.signals.length
  return <div className="space-y-6">
    <PageHeading eyebrow="Mobility systems" title="Traffic intelligence" description="The street graph and signal locations are modeled. Traffic readings, vehicle movement, congestion, and route optimization are not available in this release." action={<StatusTag tone="amber">Simulation not implemented</StatusTag>} />
    <div className="grid gap-5 xl:grid-cols-[1.35fr_.65fr]">
      <article className="overflow-hidden border border-line bg-panel"><div className="flex items-center justify-between border-b border-line px-4 py-3"><div><div className="text-[9px] uppercase tracking-[.16em] text-slate-500">Network geometry</div><div className="mt-1 text-xs text-slate-200">{map.city.name} street graph</div></div><Link to="/digital-city" className="text-[10px] text-acid hover:text-white">Explore map <ArrowRight className="ml-1 inline" size={12} /></Link></div><div className="h-[300px] bg-[#0b0e09]"><CityFootprint map={map} /></div></article>
      <div className="flex flex-col border border-line bg-panel p-5"><div className="text-[9px] font-semibold uppercase tracking-[.16em] text-slate-500">Available network inventory</div><div className="mt-6 grid grid-cols-2 gap-y-7"><Metric label="Road links" value={dashboard.metrics.total_road_segments} /><Metric label="Intersections" value={dashboard.metrics.total_intersections} /><Metric label="Signal locations" value={signals} /><Metric label="Mean posted limit" value={dashboard.metrics.average_posted_speed_limit_kph == null ? '—' : `${dashboard.metrics.average_posted_speed_limit_kph.toFixed(0)} km/h`} note="Not observed speed" /></div><div className="mt-auto border-t border-line pt-4 text-[10px] leading-5 text-slate-500">Counts come from the city model. No current traffic conditions are being measured.</div></div>
    </div>
    <section className="grid gap-3 md:grid-cols-3"><EmptyPanel title="Vehicle counts" detail="No vehicle dataset or movement model is connected." /><EmptyPanel title="Congestion state" detail="Road speeds and congestion levels are unavailable." /><EmptyPanel title="Routing and alternatives" detail="Route planning and optimization are planned for a later phase." icon={Route} /></section>
  </div>
}

function UtilityPage({ dashboard, map, type }: { dashboard: Dashboard; map: CityMap; type: 'electricity' | 'water' }) {
  const isElectric = type === 'electricity'
  const count = isElectric ? dashboard.metrics.energy_infrastructure_assets : dashboard.metrics.water_infrastructure_assets
  return <div className="space-y-6">
    <PageHeading eyebrow={isElectric ? 'Power systems' : 'Water systems'} title={isElectric ? 'Energy infrastructure' : 'Water infrastructure'} description={isElectric ? 'A registry of modeled substations and transformers. Consumption, capacity, network load, and outage monitoring are not implemented.' : 'A registry of modeled treatment, storage, and pump assets. Consumption, flow, service levels, and leak monitoring are not implemented.'} action={<StatusTag tone="amber">Inventory only</StatusTag>} />
    <section className="grid gap-5 xl:grid-cols-[.62fr_1.38fr]">
      <article className="flex min-h-[270px] flex-col justify-between border border-line bg-panel p-5"><div><div className="text-[9px] font-semibold uppercase tracking-[.17em] text-slate-500">Registered assets</div><div className="mt-5 flex items-end gap-3"><span className="text-6xl font-medium leading-none tracking-[-.07em] text-white tabular-nums">{count}</span><span className="pb-1 text-[11px] text-muted">{isElectric ? 'electricity assets' : 'water assets'}</span></div></div><div className="mt-8 border-t border-line pt-4"><div className="flex items-center gap-2 text-[10px] text-slate-400"><span className="h-1.5 w-1.5 rounded-full bg-amber" />Provisioned model records</div><p className="mt-2 text-[10px] leading-5 text-slate-600">The status below is static seed metadata. It does not indicate live equipment health.</p></div></article>
      <article className="border border-line bg-panel px-4 py-4 sm:px-5"><div className="flex items-center justify-between border-b border-line pb-3"><div><div className="text-[9px] font-semibold uppercase tracking-[.16em] text-slate-500">Asset register</div><h2 className="mt-1 text-xs font-medium text-white">{isElectric ? 'Electricity distribution' : 'Water distribution'}</h2></div><Database size={14} className="text-slate-500" /></div><AssetInventory assets={map.utility_assets} type={type} /></article>
    </section>
    <section className="grid gap-3 md:grid-cols-3">{(isElectric ? [
      ['Energy consumption', 'No metering history is available.'], ['Network loading', 'Capacity and load calculations are not implemented.'], ['Outage simulation', 'Power interruption scenarios are not available.'],
    ] : [
      ['Water consumption', 'No metering history is available.'], ['Storage levels', 'Reservoir levels and flow are not measured.'], ['Leak simulation', 'Leak and shortage scenarios are not available.'],
    ]).map(([title, detail]) => <EmptyPanel key={title} title={title} detail={detail} icon={isElectric ? Zap : Droplets} />)}</section>
    <div className="flex items-center gap-2 text-[10px] text-slate-500"><Link to="/digital-city" className="text-acid hover:text-white">View asset locations in the city model <ArrowRight className="ml-1 inline" size={12} /></Link></div>
  </div>
}

function DisasterPage({ dashboard, map }: { dashboard: Dashboard; map: CityMap }) {
  return <div className="space-y-6">
    <PageHeading eyebrow="Resilience planning" title="Disaster workspace" description="City geometry and infrastructure are available for reference. Hazard simulation and impact analysis have not been implemented." action={<StatusTag tone="amber">No scenario engine</StatusTag>} />
    <section className="grid gap-5 xl:grid-cols-[1fr_.8fr]">
      <article className="overflow-hidden border border-line bg-panel"><div className="flex items-center justify-between border-b border-line px-4 py-3"><div><div className="text-[9px] uppercase tracking-[.16em] text-slate-500">Reference map</div><div className="mt-1 text-xs text-slate-200">{map.city.name} · baseline inventory</div></div><Link to="/digital-city" className="text-[10px] text-acid">Open interactive map <ArrowRight className="ml-1 inline" size={12} /></Link></div><div className="h-[330px] bg-[#0b0e09]"><CityFootprint map={map} /></div></article>
      <div className="flex flex-col justify-between border border-line bg-panel p-5"><div><div className="flex h-9 w-9 items-center justify-center border border-amber/25 bg-amber/[.06] text-amber"><ShieldAlert size={17} /></div><div className="mt-5 text-[9px] font-semibold uppercase tracking-[.16em] text-slate-500">Prepared for future simulation</div><h2 className="mt-2 max-w-md text-xl font-medium leading-snug tracking-[-.03em] text-white">Impacts will be calculated from the city model when scenario services are available.</h2></div><div className="mt-7 grid grid-cols-2 gap-5 border-t border-line pt-5"><Metric label="Road network" value={dashboard.metrics.total_road_segments} /><Metric label="Mapped buildings" value={dashboard.metrics.total_buildings} /><Metric label="Utility assets" value={dashboard.metrics.total_utility_assets} /><Metric label="Sensors provisioned" value={dashboard.metrics.total_sensors} /></div></div>
    </section>
    <section className="grid gap-3 md:grid-cols-3"><EmptyPanel title="Hazard scenarios" detail="Flood and other event simulation is not implemented." icon={AlertTriangle} /><EmptyPanel title="Affected areas" detail="No hazard extent or impact zone has been calculated." icon={MapPinned} /><EmptyPanel title="Road and asset impact" detail="Road closures and infrastructure impacts are unavailable." icon={Route} /></section>
  </div>
}

function AnalyticsPage({ dashboard, map }: { dashboard: Dashboard; map: CityMap }) {
  const categories = [
    ['Residential', dashboard.metrics.building_categories.residential, '#d1f36a'],
    ['Commercial', dashboard.metrics.building_categories.commercial, '#82bea3'],
    ['Industrial', dashboard.metrics.building_categories.industrial, '#dfb96b'],
    ['Healthcare', dashboard.metrics.building_categories.hospital, '#d88978'],
    ['Education', dashboard.metrics.building_categories.educational, '#98aa8d'],
  ] as const
  const total = categories.reduce((sum, [, value]) => sum + value, 0)
  const averageLength = map.roads.length ? map.roads.reduce((sum, road) => sum + road.length_m, 0) / map.roads.length : null
  return <div className="space-y-6">
    <PageHeading eyebrow="Urban intelligence · current inventory" title="City analytics" description="An evidence-based view of the seeded city model. These are current inventory summaries, not historical trends or predictions." action={<StatusTag tone="quiet">Snapshot · API data</StatusTag>} />
    <section className="grid gap-5 xl:grid-cols-[1fr_.8fr]">
      <article className="border border-line bg-panel p-5 sm:p-6"><div className="flex items-end justify-between border-b border-line pb-4"><div><div className="text-[9px] font-semibold uppercase tracking-[.16em] text-slate-500">Building stock</div><h2 className="mt-1.5 text-base font-medium text-white">Land use composition</h2></div><span className="text-xs text-muted">{total} total structures</span></div><div className="mt-6 space-y-5">{categories.map(([label, value, color], index) => <div key={label} className={`soft-rise soft-rise-delay-${Math.min(index, 3)}`}><div className="mb-2 flex items-baseline justify-between"><span className="text-xs text-slate-300">{label}</span><span className="text-xs tabular-nums text-slate-200">{value}<span className="ml-2 text-[10px] text-slate-600">{total ? `${(value / total * 100).toFixed(1)}%` : '—'}</span></span></div><div className="h-[3px] bg-elevated"><div className="h-full transition-[width] duration-500" style={{ width: total ? `${value / total * 100}%` : '0%', background: color }} /></div></div>)}</div></article>
      <article className="flex flex-col justify-between border border-line bg-panel p-5"><div><div className="text-[9px] font-semibold uppercase tracking-[.16em] text-slate-500">Network profile</div><h2 className="mt-1.5 text-base font-medium text-white">Modeled street system</h2><div className="mt-7 grid grid-cols-2 gap-y-7"><Metric label="Road segments" value={dashboard.metrics.total_road_segments} /><Metric label="Intersections" value={dashboard.metrics.total_intersections} /><Metric label="Mean segment length" value={averageLength == null ? '—' : `${averageLength.toFixed(0)} m`} /><Metric label="Signalized nodes" value={map.signals.length} /></div></div><div className="mt-7 border-t border-line pt-4 text-[10px] leading-5 text-slate-500">Segment length is calculated from the road coordinates returned by the city map API. No historical comparisons are available.</div></article>
    </section>
    <section className="grid gap-3 md:grid-cols-3"><EmptyPanel title="Historical comparisons" detail="Time-series snapshots are not available." /><EmptyPanel title="Forecasts" detail="Prediction models and uncertainty ranges are not implemented." /><EmptyPanel title="Infrastructure risk" detail="Risk scoring is not available in the current city model." icon={Gauge} /></section>
  </div>
}

function ScenariosPage({ dashboard }: { dashboard: Dashboard }) {
  return <div className="space-y-6">
    <PageHeading eyebrow="Planning workspace" title="Scenario manager" description="Scenario creation, saved runs, and before-and-after comparisons are not implemented. This workspace reports the available baseline city inventory without implying a simulation can run." action={<StatusTag tone="amber">Scenario service unavailable</StatusTag>} />
    <section className="grid gap-5 xl:grid-cols-[1.05fr_.95fr]">
      <article className="flex min-h-[310px] flex-col justify-between border border-line bg-panel p-5 sm:p-7"><div><div className="flex items-center gap-2 text-[9px] font-semibold uppercase tracking-[.17em] text-slate-500"><Layers3 size={13} />Baseline city</div><h2 className="mt-5 max-w-lg text-2xl font-medium leading-tight tracking-[-.04em] text-white">A scenario workspace needs a model to compare against.</h2><p className="mt-3 max-w-md text-xs leading-6 text-muted">{dashboard.city.name} provides the current spatial baseline. Scenario definitions, runs, and outcome persistence will be added with the simulation engine.</p></div><div className="mt-8 flex flex-wrap gap-2"><StatusTag tone="green">Baseline available</StatusTag><StatusTag tone="quiet">No saved scenarios</StatusTag><StatusTag tone="quiet">No simulation runs</StatusTag></div></article>
      <article className="border border-line bg-panel p-5"><div className="text-[9px] font-semibold uppercase tracking-[.16em] text-slate-500">Baseline scope</div><div className="mt-4 divide-y divide-line">{[
        { icon: Route, label: 'Connected road links', value: dashboard.metrics.total_road_segments },
        { icon: Building2, label: 'Mapped buildings', value: dashboard.metrics.total_buildings },
        { icon: Zap, label: 'Electricity assets', value: dashboard.metrics.energy_infrastructure_assets },
        { icon: Droplets, label: 'Water assets', value: dashboard.metrics.water_infrastructure_assets },
      ].map(({ icon: Icon, label, value }) => <div key={label} className="flex items-center gap-3 py-3"><Icon size={14} className="text-slate-500" /><span className="flex-1 text-[11px] text-slate-300">{label}</span><span className="text-sm tabular-nums text-white">{value}</span></div>)}</div><div className="mt-3 border-t border-line pt-4"><EmptyPanel title="Scenario actions are not active" detail="Create, duplicate, run, and compare controls will appear when the scenario API is implemented." icon={Radio} /></div></article>
    </section>
  </div>
}

export function SectionPage({ module }: { module: ModuleId }) {
  const { cityId } = useSelectedCity()
  const { data, loading, error, retry } = useCitySnapshot(cityId)
  const definition = definitions[module]
  const Icon = definition.icon
  const utilityType = module === 'energy' ? 'electricity' : 'water'
  const content = useMemo(() => {
    if (!data) return null
    if (module === 'traffic') return <TrafficPage dashboard={data.dashboard} map={data.map} />
    if (module === 'energy' || module === 'water') return <UtilityPage dashboard={data.dashboard} map={data.map} type={utilityType} />
    if (module === 'disaster') return <DisasterPage dashboard={data.dashboard} map={data.map} />
    if (module === 'analytics') return <AnalyticsPage dashboard={data.dashboard} map={data.map} />
    return <ScenariosPage dashboard={data.dashboard} />
  }, [data, module, utilityType])

  if (loading) return <LoadingState label={`Loading ${definition.title.toLowerCase()}`} />
  if (error) return <div className="grid min-h-[50vh] place-items-center"><div className="max-w-md text-center"><CircleAlert size={20} className="mx-auto text-amber" /><h1 className="mt-4 text-base font-medium text-white">City data unavailable</h1><p className="mt-2 text-xs leading-5 text-muted">{error}</p><button onClick={retry} className="mt-4 inline-flex items-center gap-2 border border-line px-3 py-2 text-xs text-slate-300"><RefreshCw size={13} />Retry</button></div></div>
  if (!data) return <div className="grid min-h-[50vh] place-items-center text-sm text-muted">No city baseline is configured.</div>
  return <div className="relative"><span className="sr-only">{Icon.name}</span>{content}</div>
}
