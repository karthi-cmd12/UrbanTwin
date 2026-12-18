import { Suspense, lazy, useEffect, useState } from 'react'
import { AlertCircle, LoaderCircle } from 'lucide-react'
import { cityApi, type CityMap } from '../../lib/cityApi'
import { PageHeading } from '../../components/ui/PageHeading'
import { StatusTag } from '../../components/ui/StatusTag'
import { useTrafficSnapshot } from '../traffic/useTrafficSnapshot'
import { useEnergySnapshot } from '../energy/useEnergySnapshot'
import { useWaterSnapshot } from '../water/useWaterSnapshot'
import { useDisasterSnapshot } from '../disasters/useDisasterSnapshot'
import { useSelectedCity } from '../shared/SelectedCityContext'
import { GeographicCityWorkspace } from './GeographicCityWorkspace'

const CityScene = lazy(() => import('./CityScene').then((module) => ({ default: module.CityScene })))

export function DigitalCityPage() {
  const [data, setData] = useState<CityMap | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const { city, cityId, loading: cityLoading, error: cityError, retry: retryCities } = useSelectedCity()
  const mapData = city?.is_simulated && data?.city.id === city.id ? data : null
  const trafficState = useTrafficSnapshot(mapData?.city.id ?? null)
  const energyState = useEnergySnapshot(mapData?.city.id ?? null)
  const waterState = useWaterSnapshot(mapData?.city.id ?? null)
  const disasterState = useDisasterSnapshot(mapData?.city.id ?? null)

  useEffect(() => {
    const controller = new AbortController()
    setData(null)
    setError(null)
    if (!cityId || !city?.is_simulated) {
      setLoading(false)
      return () => controller.abort()
    }
    setLoading(true)
    cityApi.map(cityId, controller.signal)
      .then((result) => { if (!controller.signal.aborted) setData(result) })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'The city map could not be loaded.')
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [cityId, city?.is_simulated, attempt])

  if (cityLoading) return <div role="status" className="grid min-h-[380px] place-items-center border border-line bg-panel"><span className="flex items-center gap-2 text-xs text-muted"><LoaderCircle size={15} className="animate-spin text-teal" />Loading city workspace</span></div>
  if (!city) return <div role="alert" className="grid min-h-[380px] place-items-center border border-line bg-panel px-6 text-center"><div className="max-w-md"><AlertCircle size={21} className="mx-auto text-amber" /><h2 className="mt-3 text-sm font-medium text-white">City selection unavailable</h2><p className="mt-2 text-xs text-muted">{cityError ?? 'Select a city after the city list loads.'}</p><button onClick={retryCities} className="mt-4 border border-line px-3 py-2 text-xs text-slate-200 hover:border-teal/40">Retry city list</button></div></div>

  if (!city.is_simulated) return <div className="space-y-5">
    <PageHeading eyebrow={`Geographic workspace · ${city.name}`} title="Digital City" description="Explore source geographic features within the selected city boundary. Feature coverage and completeness follow the registered import status." />
    <GeographicCityWorkspace cityId={city.id} cityName={city.name} />
  </div>

  return <div className="space-y-6">
    <PageHeading eyebrow={`City model · ${city.name}`} title="Digital City" description="Explore this simulated city's persisted network alongside its available traffic, energy, water, and emergency simulation layers." action={<div className="flex gap-2">{disasterState.error && <span role="status" title={disasterState.error}><StatusTag tone="amber">Hazard feed unavailable</StatusTag></span>}{trafficState.snapshot?.status === 'running' && <StatusTag tone="green">Traffic live</StatusTag>}{(disasterState.snapshot?.active_incidents ?? 0) > 0 && <StatusTag tone="amber">{disasterState.snapshot?.active_incidents} active hazards</StatusTag>}{trafficState.snapshot?.status !== 'running' && (disasterState.snapshot?.active_incidents ?? 0) === 0 && <StatusTag tone="quiet">Synthetic baseline</StatusTag>}</div>} />
    <Suspense fallback={<div className="grid min-h-[420px] place-items-center rounded-xl border border-line bg-panel text-sm text-slate-400">Loading interactive city renderer…</div>}>
      <CityScene data={mapData} traffic={trafficState.snapshot} energy={energyState.snapshot} water={waterState.snapshot} disaster={disasterState.snapshot} loading={loading} error={error} onRetry={() => setAttempt((value) => value + 1)} />
    </Suspense>
  </div>
}
