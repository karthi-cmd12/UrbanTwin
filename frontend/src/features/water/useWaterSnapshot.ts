import { useEffect, useState } from 'react'
import { cityApi, type WaterSnapshot } from '../../lib/cityApi'

type Store = { snapshot: WaterSnapshot | null; error: string | null; listeners: Set<() => void>; timer: number | null; loading: boolean; fetching: boolean }
const stores = new Map<string, Store>()
function getStore(cityId: string) {
  let store = stores.get(cityId)
  if (!store) { store = { snapshot: null, error: null, listeners: new Set(), timer: null, loading: true, fetching: false }; stores.set(cityId, store) }
  return store
}
function emit(store: Store) { store.listeners.forEach((listener) => listener()) }
function schedule(cityId: string, store: Store) {
  if (store.timer !== null) window.clearTimeout(store.timer)
  store.timer = store.listeners.size && store.snapshot?.status === 'running' ? window.setTimeout(() => void refresh(cityId, store), 1500) : null
}
async function refresh(cityId: string, store: Store) {
  if (store.fetching) return
  store.fetching = true
  try { store.snapshot = await cityApi.water(cityId); store.error = null }
  catch (error) { store.error = error instanceof Error ? error.message : 'Water state could not be loaded.' }
  finally { store.fetching = false; store.loading = false; emit(store); schedule(cityId, store) }
}
export function publishWater(cityId: string, snapshot: WaterSnapshot) {
  const store = getStore(cityId); store.snapshot = snapshot; store.error = null; store.loading = false; emit(store); schedule(cityId, store)
}
export function useWaterSnapshot(cityId: string | null) {
  const [, render] = useState(0)
  useEffect(() => {
    if (!cityId) return
    const store = getStore(cityId); const listener = () => render((value) => value + 1)
    store.listeners.add(listener)
    if (store.snapshot === null) void refresh(cityId, store)
    else schedule(cityId, store)
    return () => { store.listeners.delete(listener); schedule(cityId, store) }
  }, [cityId])
  if (!cityId) return { snapshot: null, error: null, loading: false, refresh: () => undefined }
  const store = getStore(cityId)
  return { snapshot: store.snapshot, error: store.error, loading: store.loading, refresh: () => refresh(cityId, store) }
}
