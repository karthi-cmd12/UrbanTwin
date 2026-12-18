import { CircleAlert } from 'lucide-react'

export function CapabilityUnavailable({ cityName, module, reason }: { cityName: string; module: string; reason: string }) {
  return <section role="status" className="border border-line bg-panel p-6 sm:p-8">
    <CircleAlert size={18} className="text-amber" />
    <h1 className="mt-3 text-sm font-medium text-white">{module} simulation unavailable for {cityName}</h1>
    <p className="mt-2 max-w-2xl text-xs leading-5 text-slate-400">{reason}</p>
    <p className="mt-2 text-[10px] text-slate-600">This city has no verified live feed for this module. No simulated readings are shown.</p>
  </section>
}
