import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Activity, ArrowUpRight, CircleAlert, Droplets, Gauge, Layers3, MapPinned, Radio, RefreshCw, Route, Zap } from 'lucide-react'
import { PageHeading } from '../../components/ui/PageHeading'
import { LoadingState } from '../../components/ui/LoadingState'
import { StatusTag } from '../../components/ui/StatusTag'
import { cityApi, type CapabilityStatus, type CityMap, type Dashboard, type GeographicStatus } from '../../lib/cityApi'
import { useTrafficSnapshot } from '../traffic/useTrafficSnapshot'
import { useSelectedCity } from '../shared/SelectedCityContext'

const categories = [
  { key: 'residential', label: 'Residential', color: '#d1f36a' },
  { key: 'commercial', label: 'Commercial', color: '#82bea3' },
  { key: 'industrial', label: 'Industrial', color: '#dfb96b' },
  { key: 'hospital', label: 'Healthcare', color: '#d88978' },
  { key: 'educational', label: 'Education', color: '#98aa8d' },
] as const

export function CityFootprint({ map }: { map: CityMap | null }) {
  if (!map) return <div className="grid h-full min-h-[250px] place-items-center bg-[#0b0e09] text-xs text-muted">City map preview unavailable</div>
  const buildingColors: Record<string, string> = Object.fromEntries(categories.map(({ key, color }) => [key, color]))
  return <svg viewBox="0 0 900 720" className="h-full w-full" role="img" aria-label={`Map preview of ${map.city.name}'s road, building and infrastructure records`}>
    <defs><pattern id="overview-grid" width="36" height="36" patternUnits="userSpaceOnUse"><path d="M36 0H0V36" fill="none" stroke="#20251c" strokeWidth="1" /></pattern></defs>
    <rect width="900" height="720" fill="#0b0e09" /><rect width="900" height="720" fill="url(#overview-grid)" />
    {map.roads.map((road) => <polyline key={road.id} points={road.coordinates.map(([x, y]) => `${x},${y}`).join(' ')} fill="none" stroke="#626b58" strokeOpacity=".65" strokeWidth="11" strokeLinecap="round" />)}
    {map.roads.map((road) => <polyline key={`${road.id}-dash`} points={road.coordinates.map(([x, y]) => `${x},${y}`).join(' ')} fill="none" stroke="#b1bc9f" strokeOpacity=".4" strokeWidth="1" strokeDasharray="8 11" />)}
    {map.buildings.map((building) => <rect key={building.id} x={building.x - building.footprint_width_m / 2} y={building.y - building.footprint_depth_m / 2} width={building.footprint_width_m} height={building.footprint_depth_m} rx="3" fill={buildingColors[building.category]} fillOpacity=".82" />)}
    {map.intersections.map((node) => <circle key={node.id} cx={node.x} cy={node.y} r="5.5" fill={node.has_traffic_signal ? '#d1f36a' : '#e4e7d9'} stroke="#0b0e09" strokeWidth="2" />)}
    {map.utility_assets.map((asset) => <rect key={asset.id} x={asset.x - 6} y={asset.y - 6} width="12" height="12" rx="2" fill={asset.asset_type.includes('water') || asset.asset_type === 'reservoir' || asset.asset_type === 'pump_station' ? '#77a9a0' : '#dfb96b'} stroke="#0b0e09" strokeWidth="2" />)}
    {map.sensors.map((sensor) => <circle key={sensor.id} cx={sensor.x} cy={sensor.y} r="2.8" fill="#d1f36a" fillOpacity=".76" />)}
  </svg>
}

export function OverviewPage() {
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [map, setMap] = useState<CityMap | null>(null)
  const [mapUnavailable, setMapUnavailable] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const { cityId, city: selectedCity } = useSelectedCity()
  const [geographicStatus, setGeographicStatus] = useState<GeographicStatus | null>(null)
  const trafficEnabled = selectedCity?.capabilities?.traffic_simulation.status === 'simulated'
  const trafficState = useTrafficSnapshot(trafficEnabled ? cityId : null)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    setDashboard(null); setMap(null); setGeographicStatus(null); setMapUnavailable(false)
    if (!cityId) { setLoading(false); return () => controller.abort() }
    Promise.allSettled([
      cityApi.dashboard(cityId, controller.signal), cityApi.map(cityId, controller.signal),
      cityApi.geospatialStatus(cityId, controller.signal),
    ]).then(([dashboardResult, mapResult, geographicResult]) => {
      if (controller.signal.aborted) return
      if (dashboardResult.status === 'fulfilled') setDashboard(dashboardResult.value)
      else setError(dashboardResult.reason instanceof Error ? dashboardResult.reason.message : 'City overview could not be loaded.')
      if (mapResult.status === 'fulfilled') setMap(mapResult.value)
      else setMapUnavailable(true)
      if (geographicResult.status === 'fulfilled') setGeographicStatus(geographicResult.value)
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [cityId, attempt])

  if (loading) return <LoadingState label="Loading selected city intelligence" />
  if (error) return <div className="grid min-h-[55vh] place-items-center"><div className="max-w-md text-center"><CircleAlert size={22} className="mx-auto text-amber" /><h1 className="mt-4 text-lg font-medium text-white">City data unavailable</h1><p className="mt-2 text-sm leading-6 text-muted">{error}</p><button onClick={() => setAttempt((value) => value + 1)} className="mt-5 inline-flex items-center gap-2 border border-line px-4 py-2 text-xs text-slate-200 transition-colors hover:border-acid/40"><RefreshCw size={13} />Retry connection</button></div></div>
  if (!dashboard) return <div className="grid min-h-[55vh] place-items-center text-center"><div><MapPinned className="mx-auto text-muted" size={22} /><h1 className="mt-4 text-lg font-medium text-white">No city model found</h1><p className="mt-2 text-sm text-muted">No city is currently selected or available from the API.</p></div></div>

  const { city, metrics } = dashboard
  const totalBuildings = Object.values(metrics.building_categories).reduce((sum, value) => sum + value, 0)
  const simulationModules: { name: string; capability: CapabilityStatus }[] = selectedCity?.capabilities ? [
    { name: 'traffic', capability: selectedCity.capabilities.traffic_simulation },
    { name: 'energy', capability: selectedCity.capabilities.energy_simulation },
    { name: 'water', capability: selectedCity.capabilities.water_simulation },
    { name: 'disasters', capability: selectedCity.capabilities.disaster_simulation },
  ] : []
  return <div className="space-y-7 lg:space-y-9">
    <PageHeading eyebrow={`City intelligence · ${city.is_simulated ? 'synthetic demonstration model' : 'geographic city model'}`} title={city.name} description={`${city.description} Operational telemetry is not connected. Geographic and simulation capabilities are reported separately.`} action={<Link to="/digital-city" className="inline-flex items-center gap-2 bg-acid px-4 py-2.5 text-[11px] font-semibold text-[#11140b] transition duration-200 hover:bg-[#e0ff89] focus-visible:outline focus-visible:outline-2 focus-visible:outline-acid">Open digital city <ArrowUpRight size={14} /></Link>} />

    <section aria-label="Selected city data and capabilities" className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
      <CapabilityCard label="City data" value={city.is_simulated ? 'Synthetic demonstration' : 'Geographic city'} note={`${selectedCity?.administrative_region ?? 'Administrative region not recorded'} · ${city.coordinate_system}`} />
      <CapabilityCard label="Geographic import" value={geographicStatus?.data_status.replace('_', ' ') ?? 'Status unavailable'} note={`${geographicStatus?.feature_count.toLocaleString() ?? '—'} features · coverage ${geographicStatus?.coverage_completeness ?? 'unknown'}`} />
      <CapabilityCard label="Simulation modules" value={selectedCity?.capabilities ? simulationModules.filter(({ capability }) => capability.status === 'simulated').map(({ name }) => name).join(', ') || 'None configured' : 'Checking'} note="Only modules marked simulated have a synthetic runtime; no live feeds are connected." />
      <CapabilityCard label="Live feeds" value="Not connected" note="No verified traffic, utility, sensor or emergency feed is configured." />
    </section>

    <section aria-label="City and traffic metrics" className="grid grid-cols-2 divide-x divide-line border-y border-line xl:grid-cols-4">
      {[
        { label: 'Vehicles', value: trafficState.snapshot?.total_vehicles ?? '—', icon: Route, note: trafficState.snapshot?.status ?? 'Traffic model unavailable' },
        { label: 'Traffic speed', value: trafficState.snapshot?.average_speed_kph == null ? '—' : `${trafficState.snapshot.average_speed_kph} km/h`, icon: Gauge, note: 'Occupied roads only' },
        { label: 'Congested roads', value: trafficState.snapshot ? `${trafficState.snapshot.congestion_pct}%` : '—', icon: Activity, note: 'High congestion share' },
        { label: 'Road closures', value: trafficState.snapshot?.closed_road_ids.length ?? '—', icon: CircleAlert, note: 'Current simulation' },
      ].map(({ label, value, icon: Icon, note }, index) => <article key={label} className={`soft-rise px-4 py-4 sm:px-6 sm:py-5 ${index > 1 ? 'border-t border-line xl:border-t-0' : ''} ${index % 2 === 1 ? 'xl:border-r' : ''}`}>
        <div className="flex items-center justify-between"><span className="text-[10px] font-medium uppercase tracking-[.14em] text-muted">{label}</span><Icon size={15} strokeWidth={1.6} className="text-acid/80" /></div>
        <div className="mt-3 text-[1.7rem] font-medium leading-none tracking-[-.05em] text-white tabular-nums sm:text-3xl">{typeof value === 'number' ? value.toLocaleString() : value}</div>
        <div className="mt-2 text-[10px] text-slate-600">{note}</div>
      </article>)}
    </section>

    <section className="grid gap-6 xl:grid-cols-[1.15fr_.85fr]">
      <article className="min-w-0 overflow-hidden border border-line bg-panel">
        <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-4 sm:px-5"><div><div className="text-[9px] font-semibold uppercase tracking-[.18em] text-slate-500">Spatial model</div><h2 className="mt-1.5 text-sm font-medium text-white">{city.is_simulated ? 'Synthetic city network' : 'Geographic city coverage'}</h2></div><StatusTag tone="acid">{city.is_simulated ? `${map?.roads.length ?? metrics.total_road_segments} road links` : geographicStatus?.data_status.replace('_', ' ') ?? 'status unavailable'}</StatusTag></div>
        {city.is_simulated ? <Link to="/digital-city" aria-label={`Open simulated ${city.name} map`} className="group relative block h-[270px] overflow-hidden bg-[#0b0e09] sm:h-[330px]"><CityFootprint map={map} /><div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between bg-gradient-to-t from-[#0b0e09] via-[#0b0e09]/75 to-transparent px-4 pb-4 pt-12"><div><div className="text-[9px] uppercase tracking-[.16em] text-slate-500">{map?.intersections.length ?? metrics.total_intersections} intersections · {map?.buildings.length ?? metrics.total_buildings} buildings</div><div className="mt-1 text-xs text-slate-200">Explore the synthetic demonstration model</div></div><span className="grid h-8 w-8 place-items-center border border-line bg-ink/80 text-acid transition group-hover:border-acid/50"><ArrowUpRight size={15} /></span></div></Link> : <Link to="/digital-city" aria-label={`Open geographic ${city.name} map`} className="grid h-[270px] place-items-center bg-[#0b0e09] px-6 text-center sm:h-[330px]"><div className="max-w-sm"><MapPinned size={22} className="mx-auto text-teal" /><p className="mt-3 text-xs text-slate-200">{geographicStatus?.boundary_available ? 'Validated boundary registered' : 'No geographic boundary registered'}</p><p className="mt-2 text-[10px] leading-4 text-slate-500">{geographicStatus?.feature_count ?? 0} imported features · coverage completeness is {geographicStatus?.coverage_completeness ?? 'unverified'}. Open the geographic viewer to inspect available source data.</p></div></Link>}
        {mapUnavailable && <div className="border-t border-line px-4 py-2 text-[10px] text-amber">The map preview did not load; dashboard metrics remain available.</div>}
      </article>

      <div className="grid content-start gap-6">
        <article className="border border-line bg-panel px-4 py-4 sm:px-5"><div className="flex items-end justify-between"><div><div className="text-[9px] font-semibold uppercase tracking-[.18em] text-slate-500">Land use</div><h2 className="mt-1.5 text-sm font-medium text-white">Building mix</h2></div><span className="text-[10px] text-muted">{totalBuildings} total</span></div>
          <div className="mt-5 flex h-2 overflow-hidden bg-elevated" aria-label="Building category distribution">{categories.map(({ key, color }) => { const count = metrics.building_categories[key]; return count > 0 && totalBuildings > 0 ? <span key={key} title={`${key}: ${count}`} style={{ width: `${count / totalBuildings * 100}%`, backgroundColor: color }} /> : null })}</div>
          <div className="mt-4 grid grid-cols-2 gap-x-5 gap-y-3">{categories.map(({ key, label, color }) => { const count = metrics.building_categories[key]; return <div key={key} className="flex items-center justify-between gap-2"><div className="flex min-w-0 items-center gap-2"><span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: color }} /><span className="truncate text-[10px] text-slate-400">{label}</span></div><span className="text-[10px] tabular-nums text-slate-200">{count}</span></div> })}</div>
        </article>

        <article className="border border-line bg-panel px-4 py-4 sm:px-5"><div className="flex items-end justify-between"><div><div className="text-[9px] font-semibold uppercase tracking-[.18em] text-slate-500">Infrastructure inventory</div><h2 className="mt-1.5 text-sm font-medium text-white">Installed assets</h2></div><Layers3 size={15} className="text-acid" /></div>
          <div className="mt-3 divide-y divide-line/80">{[
            { icon: Zap, name: 'Electricity', detail: 'Substations · transformers', count: metrics.energy_infrastructure_assets },
            { icon: Droplets, name: 'Water', detail: 'Treatment · reservoir · pump', count: metrics.water_infrastructure_assets },
            { icon: Radio, name: 'Sensor locations', detail: 'Provisioned · no readings', count: metrics.total_sensors },
          ].map(({ icon: Icon, name, detail, count }) => <div key={name} className="flex items-center gap-3 py-3"><Icon size={15} className="shrink-0 text-slate-400" strokeWidth={1.6} /><div className="min-w-0 flex-1"><div className="text-[11px] text-slate-200">{name}</div><div className="mt-0.5 truncate text-[9px] text-slate-600">{detail}</div></div><span className="text-sm tabular-nums text-white">{count}</span></div>)}</div>
          <div className="flex items-center gap-2 border-t border-line pt-3 text-[9px] text-slate-600"><span className="h-1.5 w-1.5 rounded-full bg-amber" />Inventory only · operating telemetry is unavailable</div>
        </article>
      </div>
    </section>

    <section className="grid gap-5 border-t border-line pt-5 md:grid-cols-[.72fr_1.28fr]">
      <div><div className="flex items-center gap-2 text-[9px] font-semibold uppercase tracking-[.17em] text-slate-500"><Radio size={12} />Operational activity</div><p className="mt-2 max-w-sm text-[11px] leading-5 text-slate-500">No event stream is connected. Historical alerts and live changes are not available in this release.</p></div>
      <div className="flex flex-wrap gap-2 md:justify-end"><StatusTag tone={city.is_simulated ? 'green' : 'quiet'} dot>{city.is_simulated ? 'Synthetic demo inventory' : 'Imported city inventory'}</StatusTag><StatusTag tone={trafficState.snapshot?.status === 'running' ? 'acid' : 'quiet'}>{trafficEnabled ? `Traffic simulation · ${trafficState.snapshot?.status ?? 'stopped'}` : 'Traffic simulation unavailable'}</StatusTag><StatusTag tone="quiet">Live sensors disconnected</StatusTag><StatusTag tone="quiet">Alerts unavailable</StatusTag></div>
    </section>
  </div>
}

function CapabilityCard({ label, value, note }: { label: string; value: string; note: string }) {
  return <article className="border border-line bg-panel px-3 py-3"><div className="text-[8px] font-semibold uppercase tracking-[.13em] text-slate-500">{label}</div><div className="mt-1.5 truncate text-[11px] font-medium capitalize text-slate-200">{value}</div><div className="mt-1 text-[9px] leading-4 text-slate-600">{note}</div></article>
}
