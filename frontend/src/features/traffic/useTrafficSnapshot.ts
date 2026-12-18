import { useEffect, useState } from 'react'
import { cityApi, type TrafficSnapshot } from '../../lib/cityApi'

type Store = { snapshot: TrafficSnapshot | null; error: string | null; listeners: Set<() => void>; timer: number | null; loading: boolean }
const stores = new Map<string, Store>()
function getStore(cityId: string) {
  let store = stores.get(cityId)
  if (!store) { store = { snapshot: null, error: null, listeners: new Set(), timer: null, loading: true }; stores.set(cityId, store) }
  return store
}
function emit(store: Store) { store.listeners.forEach((listener) => listener()) }
async function refresh(cityId: string, store: Store) {
  try { store.snapshot = await cityApi.traffic(cityId); store.error = null }
  catch (error) { store.error = error instanceof Error ? error.message : 'Traffic state could not be loaded.' }
  finally { store.loading = false; emit(store); schedule(cityId, store) }
}
function schedule(cityId: string, store: Store) {
  if (store.timer !== null) window.clearTimeout(store.timer)
  store.timer = store.listeners.size && store.snapshot?.status === 'running' ? window.setTimeout(() => void refresh(cityId, store), 1200) : null
}
export function publishTraffic(cityId: string, snapshot: TrafficSnapshot) {
  const store = getStore(cityId); store.snapshot = snapshot; store.error = null; store.loading = false; emit(store); schedule(cityId, store)
}
export function useTrafficSnapshot(cityId: string | null) {
  const [, render] = useState(0)
  useEffect(() => {
    if (!cityId) return
    const store = getStore(cityId); const listener = () => render((value) => value + 1)
    store.listeners.add(listener)
    if (store.snapshot === null) void refresh(cityId, store)
    else schedule(cityId, store)
    return () => { store.listeners.delete(listener); schedule(cityId, store) }
  }, [cityId])
  if (!cityId) return { snapshot: null, error: null, loading: false }
  const store = getStore(cityId)
  return { snapshot: store.snapshot, error: store.error, loading: store.loading, refresh: () => refresh(cityId, store) }
}
