import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import {
  Activity, AlertTriangle, BarChart3, Building2, ChevronLeft, ChevronRight,
  Droplets, Gauge, LayoutDashboard, Menu, Radio, Zap, X,
} from 'lucide-react'
import { StatusTag } from '../components/ui/StatusTag'
import { cityApi, type Health } from '../lib/cityApi'
import { useSelectedCity } from '../features/shared/SelectedCityContext'

const groups = [
  { label: 'CITY OPERATIONS', items: [
    { label: 'Overview', path: '/', icon: LayoutDashboard },
    { label: 'Digital City', path: '/digital-city', icon: Building2 },
  ] },
  { label: 'INFRASTRUCTURE', items: [
    { label: 'Traffic', path: '/traffic', icon: Activity },
    { label: 'Energy', path: '/energy', icon: Zap },
    { label: 'Water', path: '/water', icon: Droplets },
    { label: 'Emergency response', path: '/disaster-simulation', icon: AlertTriangle },
  ] },
  { label: 'INTELLIGENCE', items: [
    { label: 'Analytics', path: '/analytics', icon: BarChart3 },
    { label: 'Scenarios', path: '/scenarios', icon: Radio },
  ] },
]
const pageNames: Record<string, string> = {
  '/': 'Overview', '/digital-city': 'Digital City', '/traffic': 'Traffic operations', '/energy': 'Energy systems',
  '/water': 'Water network', '/disaster-simulation': 'Emergency response', '/analytics': 'City analytics', '/scenarios': 'Scenario manager',
}

export function AppShell() {
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [health, setHealth] = useState<Health | null>(null)
  const [healthError, setHealthError] = useState(false)
  const [checking, setChecking] = useState(true)
  const location = useLocation()
  const { cities, city, cityId, setCityId, loading: citiesLoading, error: citiesError, retry: retryCities } = useSelectedCity()
  const current = pageNames[location.pathname] ?? 'Overview'

  useEffect(() => {
    let active = true
    const refresh = async () => {
      try {
        const result = await cityApi.health()
        if (active) { setHealth(result); setHealthError(false) }
      } catch {
        if (active) { setHealth(null); setHealthError(true) }
      } finally { if (active) setChecking(false) }
    }
    void refresh()
    const timer = window.setInterval(refresh, 45_000)
    return () => { active = false; window.clearInterval(timer) }
  }, [])

  const healthTone = health?.status === 'ok' ? 'green' : health || healthError ? 'amber' : 'quiet'
  const healthLabel = checking && !health && !healthError ? 'Connecting' : healthError ? 'API unavailable' : health?.database === 'ok' ? 'Systems online' : 'Database unavailable'

  return <div className="urban-app min-h-screen bg-ink text-slate-800">
    {mobileOpen && <button aria-label="Close navigation" className="fixed inset-0 z-30 bg-slate-950/35 backdrop-blur-sm lg:hidden" onClick={() => setMobileOpen(false)} />}
    <aside className={`sidebar-shell fixed inset-y-0 left-0 z-40 flex w-[258px] flex-col border-r border-line bg-white ${collapsed ? 'lg:w-[78px]' : 'lg:w-[258px]'} ${mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}>
      <div className={`flex h-[78px] items-center border-b border-line ${collapsed ? 'justify-center px-2' : 'gap-3 px-5'}`}>
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[#163f3b] text-[#d4e5dc]"><Gauge size={19} strokeWidth={1.9} /></div>
        {!collapsed && <div className="min-w-0"><div className="text-[15px] font-semibold tracking-[-.045em] text-[#20302b]">URBAN<span className="text-acid">TWIN</span></div><div className="mt-1 text-[9px] font-medium uppercase tracking-[.15em] text-slate-500">Urban intelligence</div></div>}
        <button aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={() => setCollapsed(!collapsed)} className="ml-auto hidden rounded-md p-1.5 text-slate-500 transition-colors hover:bg-elevated hover:text-slate-800 lg:block">{collapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}</button>
        <button aria-label="Close navigation" onClick={() => setMobileOpen(false)} className="ml-auto rounded-md p-1.5 text-slate-500 lg:hidden"><X size={16} /></button>
      </div>
      <nav aria-label="Primary navigation" className="flex-1 space-y-7 overflow-y-auto px-3 pb-4 pt-7">
        {groups.map((group) => <div key={group.label}>
          <div className={`mb-2.5 px-3 text-[9px] font-semibold tracking-[.13em] text-slate-500 ${collapsed ? 'lg:hidden' : ''}`}>{group.label}</div>
          <div className="space-y-1">{group.items.map(({ label, path, icon: Icon }) => <NavLink key={path} to={path} end={path === '/'} title={collapsed ? label : undefined} onClick={() => setMobileOpen(false)} className={({ isActive }) => `group relative flex h-10 items-center gap-3 rounded-md px-3 text-[12px] transition-colors ${isActive ? 'bg-[#e8f1ee] font-semibold text-[#185f57]' : 'text-slate-600 hover:bg-[#f3f6f4] hover:text-slate-900'}`}>
            <Icon size={16} strokeWidth={1.7} /><span className={collapsed ? 'lg:sr-only' : 'truncate'}>{label}</span>
            {location.pathname === path && <span className="absolute bottom-2 left-0 top-2 w-[2px] rounded-r bg-acid" />}
          </NavLink>)}</div>
        </div>)}
      </nav>
      <div className="border-t border-line p-4">
        {!collapsed && <div className="mb-3 text-[10px] leading-5 text-slate-600">Simulate. Predict. Optimize.</div>}
        <div className={`flex items-center gap-2 text-[9px] font-medium uppercase tracking-[.1em] text-slate-500 ${collapsed ? 'justify-center' : ''}`}><span className="h-1.5 w-1.5 rounded-full bg-teal" />{!collapsed && `City model · ${city?.name ?? 'unavailable'}`}</div>
      </div>
    </aside>

    <main className={`min-h-screen transition-[margin] duration-200 ${collapsed ? 'lg:ml-[78px]' : 'lg:ml-[258px]'}`}>
      <header className="sticky top-0 z-20 flex min-h-[68px] items-center justify-between gap-4 border-b border-line bg-white/95 px-4 backdrop-blur sm:px-7">
        <div className="flex min-w-0 items-center gap-3"><button aria-label="Open navigation" onClick={() => setMobileOpen(true)} className="rounded-md p-2 text-slate-600 hover:bg-elevated lg:hidden"><Menu size={18} /></button><div className="min-w-0"><div className="flex items-center gap-2 text-[10px] text-slate-500"><span className="hidden sm:inline">OPERATIONS</span><span className="hidden text-slate-400 sm:inline">/</span><span className="truncate font-medium text-slate-700">{current}</span></div><div className="mt-1 flex items-center gap-2"><select aria-label="Select city" title={cities.find((item) => item.id === cityId)?.is_simulated ? 'Synthetic demonstration city' : 'Real city record; geographic availability is reported in the workspace'} className="max-w-[230px] rounded border border-line bg-white px-2 py-1 text-[12px] font-medium text-slate-800" value={cityId ?? ''} disabled={citiesLoading || !cities.length} onChange={(event) => setCityId(event.target.value)}>{citiesLoading && !cities.length && <option value="">Loading cities…</option>}{cities.map((item) => { const modules = item.capabilities ? [item.capabilities.traffic_simulation, item.capabilities.energy_simulation, item.capabilities.water_simulation, item.capabilities.disaster_simulation].filter((capability) => capability.status === 'simulated').length : 0; return <option key={item.id} value={item.id}>{item.name}{item.administrative_region ? ` · ${item.administrative_region}` : ''}{item.is_simulated ? ' · demo' : ' · city'}{` · ${modules} modules`}</option> })}</select><span className="hidden text-[10px] text-slate-500 sm:inline">City workspace</span></div></div></div>
        <div className="flex shrink-0 items-center gap-2 sm:gap-4">{citiesError && <button onClick={retryCities} title={citiesError}><StatusTag tone="amber">Retry city list</StatusTag></button>}<button onClick={() => { setChecking(true); void cityApi.health().then((result) => { setHealth(result); setHealthError(false) }).catch(() => { setHealth(null); setHealthError(true) }).finally(() => setChecking(false)) }} aria-label="Refresh backend and database status" title="Refresh system status" className="rounded-full focus-visible:outline"><StatusTag tone={healthTone} dot>{healthLabel}</StatusTag></button><div className="hidden h-7 w-px bg-line sm:block" /><div className="hidden text-right sm:block"><div className="text-[9px] font-medium uppercase tracking-[.1em] text-slate-500">Workspace</div><div className="mt-0.5 text-[10px] text-slate-700">City operations</div></div><div className="grid h-8 w-8 place-items-center rounded-full border border-[#d3e1da] bg-[#edf3ef] text-[10px] font-semibold text-[#2d6258]">UT</div></div>
      </header>
      <div className="mx-auto max-w-[1680px] p-4 sm:p-6 lg:p-8"><div key={`${location.pathname}:${cityId ?? ''}`} className="route-enter"><Outlet /></div></div>
    </main>
  </div>
}
