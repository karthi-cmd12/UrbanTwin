import { LoaderCircle } from 'lucide-react'

export function LoadingState({ label = 'Loading city data' }: { label?: string }) {
  return <div role="status" className="grid min-h-[45vh] place-items-center text-xs text-muted">
    <div className="flex items-center gap-3"><LoaderCircle size={15} className="animate-spin text-acid" />{label}</div>
  </div>
}
