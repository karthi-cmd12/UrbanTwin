import type { ReactNode } from 'react'

export function MetricDisplay({ label, value, note, icon }: { label: string; value: string | number; note: string; icon?: ReactNode }) {
  return <article className="panel min-w-0 p-4 sm:p-5">
    <div className="flex items-center justify-between gap-3"><span className="text-[9px] font-semibold uppercase tracking-[.1em] text-slate-500">{label}</span>{icon && <span className="shrink-0 text-acid">{icon}</span>}</div>
    <div className="metric-value break-words">{typeof value === 'number' ? value.toLocaleString() : value}</div>
    <div className="mt-2 text-[10px] leading-4 text-slate-500">{note}</div>
  </article>
}
