import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { cityApi, type CitySummary } from '../../lib/cityApi'

type CityState = {
  cities: CitySummary[]
  city: CitySummary | null
  cityId: string | null
  setCityId: (id: string) => void
  loading: boolean
  error: string | null
  retry: () => void
}

const SelectedCity = createContext<CityState | null>(null)
const STORAGE_KEY = 'urbantwin.selectedCityId'

export function SelectedCityProvider({ children }: { children: ReactNode }) {
  const [cities, setCities] = useState<CitySummary[]>([])
  const [cityId, setCityIdState] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    setLoading(true)
    setError(null)
    cityApi.list().then((items) => {
      if (!active) return
      setCities(items)
      if (!items.length) {
        setCityIdState(null)
        setError('No cities are available from the API.')
        return
      }
      const storedId = window.localStorage.getItem(STORAGE_KEY)
      const next = items.find((item) => item.id === storedId)?.id ?? items[0].id
      setCityIdState(next)
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : 'City list could not be loaded.')
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [attempt])

  const setCityId = (id: string) => {
    if (!cities.some((item) => item.id === id)) return
    window.localStorage.setItem(STORAGE_KEY, id)
    setCityIdState(id)
  }

  const value = useMemo(() => ({
    cities,
    city: cities.find((item) => item.id === cityId) ?? null,
    cityId,
    setCityId,
    loading,
    error,
    retry: () => setAttempt((value) => value + 1),
  }), [cities, cityId, loading, error])

  return <SelectedCity.Provider value={value}>{children}</SelectedCity.Provider>
}

export function useSelectedCity() {
  const value = useContext(SelectedCity)
  if (!value) throw new Error('useSelectedCity must be used within SelectedCityProvider.')
  return value
}
