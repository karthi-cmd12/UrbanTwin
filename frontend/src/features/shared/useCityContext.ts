import { useEffect, useState } from 'react'
import { cityApi, type CityMap, type Dashboard, type GeographicStatus } from '../../lib/cityApi'
import { useSelectedCity } from './SelectedCityContext'

export function useCityContext() {
  const { cities, cityId: selectedCityId, setCityId, loading: cityListLoading, error: cityListError, retry } = useSelectedCity()
  const cityId = selectedCityId ?? ''
  const selectedCity = cities.find((item) => item.id === selectedCityId) ?? null
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [map, setMap] = useState<CityMap | null>(null)
  const [geographicStatus, setGeographicStatus] = useState<GeographicStatus | null>(null)
  const [geographicError, setGeographicError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!cityId) { setDashboard(null); setMap(null); setGeographicStatus(null); setLoading(false); return }
    const controller = new AbortController()
    setDashboard(null)
    setMap(null)
    setGeographicStatus(null)
    setGeographicError(null)
    setLoading(true)
    setError(null)
    Promise.allSettled([
      cityApi.dashboard(cityId, controller.signal),
      cityApi.map(cityId, controller.signal),
      cityApi.geospatialStatus(cityId, controller.signal),
    ]).then(([dashboardResult, mapResult, geographicResult]) => {
      if (controller.signal.aborted) return
      if (dashboardResult.status === 'fulfilled') setDashboard(dashboardResult.value)
      else setError(dashboardResult.reason instanceof Error ? dashboardResult.reason.message : 'City dashboard could not be loaded.')
      if (mapResult.status === 'fulfilled') setMap(mapResult.value)
      else setError((current) => current ?? (mapResult.reason instanceof Error ? mapResult.reason.message : 'City inventory could not be loaded.'))
      if (geographicResult.status === 'fulfilled') setGeographicStatus(geographicResult.value)
      else setGeographicError(geographicResult.reason instanceof Error ? geographicResult.reason.message : 'Geographic status could not be loaded.')
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [cityId, attempt])

  return { cities, city: selectedCity, cityId, setCityId, dashboard, map, geographicStatus, geographicError,
    loading: cityListLoading || loading, error: cityListError ?? error,
    retry: () => { if (cityListError) retry(); setAttempt((value) => value + 1) } }
}
