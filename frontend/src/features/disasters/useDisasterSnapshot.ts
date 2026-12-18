import { useEffect, useState } from 'react'
import { cityApi, type DisasterSnapshot } from '../../lib/cityApi'

type Store = { snapshot: DisasterSnapshot | null; error: string | null; listeners: Set<() => void>; timer: number | null; loading: boolean; fetching: boolean; revision: number; refreshAgain: boolean; refreshWaiters: (() => void)[] }
const stores = new Map<string, Store>()
function getStore(cityId: string) {
  let store = stores.get(cityId)
  if (!store) { store = { snapshot: null, error: null, listeners: new Set(), timer: null, loading: true, fetching: false, revision: 0, refreshAgain: false, refreshWaiters: [] }; stores.set(cityId, store) }
  return store
}
function emit(store: Store) { store.listeners.forEach((listener) => listener()) }
function schedule(cityId: string, store: Store) {
  if (store.timer !== null) window.clearTimeout(store.timer)
  store.timer = store.listeners.size && store.snapshot?.status === 'running' ? window.setTimeout(() => void refresh(cityId, store), 1400) : null
}
async function refresh(cityId: string, store: Store) {
  if (store.fetching) {
    store.refreshAgain = true
    return new Promise<void>((resolve) => { store.refreshWaiters.push(resolve) })
  }
  store.fetching = true
  const revision = store.revision
  try {
    const snapshot = await cityApi.disasters(cityId)
    if (revision === store.revision) { store.snapshot = snapshot; store.error = null }
  }
  catch (error) { if (revision === store.revision) store.error = error instanceof Error ? error.message : 'Disaster state could not be loaded.' }
  finally {
    store.fetching = false
    store.loading = false
    emit(store)
    if (store.refreshAgain) {
      store.refreshAgain = false
      const waiters = store.refreshWaiters.splice(0)
      void refresh(cityId, store).finally(() => waiters.forEach((resolve) => resolve()))
    } else schedule(cityId, store)
  }
}
export function publishDisaster(cityId: string, snapshot: DisasterSnapshot) {
  const store = getStore(cityId); store.revision += 1; store.snapshot = snapshot; store.error = null; store.loading = false; emit(store); schedule(cityId, store)
}
export function useDisasterSnapshot(cityId: string | null) {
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
