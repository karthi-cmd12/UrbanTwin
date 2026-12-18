import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { AppShell } from './AppShell'
import { OverviewPage } from '../features/overview/OverviewPage'
import { TrafficPage } from '../features/traffic/TrafficPage'
import { EnergyPage } from '../features/energy/EnergyPage'
import { WaterPage } from '../features/water/WaterPage'
import { DisasterPage } from '../features/disasters/DisasterPage'
import { AnalyticsPage } from '../features/analytics/AnalyticsPage'
import { ScenariosPage } from '../features/scenarios/ScenariosPage'
import { SelectedCityProvider } from '../features/shared/SelectedCityContext'

const DigitalCityPage = lazy(() => import('../features/city/DigitalCityPage').then((module) => ({ default: module.DigitalCityPage })))

export default function App() {
  return <SelectedCityProvider><Routes><Route element={<AppShell />}>
    <Route index element={<OverviewPage />} />
    <Route path="digital-city" element={<Suspense fallback={<div className="grid min-h-[55vh] place-items-center text-sm text-slate-400">Loading city view…</div>}><DigitalCityPage /></Suspense>} />
    <Route path="traffic" element={<TrafficPage />} />
    <Route path="energy" element={<EnergyPage />} />
    <Route path="water" element={<WaterPage />} />
    <Route path="disaster-simulation" element={<DisasterPage />} />
    <Route path="analytics" element={<AnalyticsPage />} />
    <Route path="scenarios" element={<ScenariosPage />} />
    <Route path="*" element={<Navigate to="/" replace />} />
  </Route></Routes></SelectedCityProvider>
}
