import type { ReactNode } from 'react'

type Tone = 'green' | 'amber' | 'red' | 'quiet' | 'acid'
const tones: Record<Tone, string> = {
  green: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  amber: 'border-amber-200 bg-amber-50 text-amber-800',
  red: 'border-rose-200 bg-rose-50 text-rose-800',
  quiet: 'border-slate-200 bg-slate-50 text-slate-600',
  acid: 'border-teal-200 bg-teal-50 text-teal-800',
}

export function StatusTag({ children, tone = 'quiet', dot = false }: { children: ReactNode; tone?: Tone; dot?: boolean }) {
  return <span className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 text-[9px] font-semibold tracking-[.015em] ${tones[tone]}`}>
    {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}{children}
  </span>
}
