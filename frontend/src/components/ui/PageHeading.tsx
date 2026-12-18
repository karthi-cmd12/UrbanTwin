import type { ReactNode } from 'react'

export function PageHeading({ eyebrow, title, description, action }: {
  eyebrow: string
  title: string
  description: string
  action?: ReactNode
}) {
  return <header className="flex flex-col justify-between gap-5 border-b border-line pb-6 sm:flex-row sm:items-end">
    <div className="max-w-3xl">
      <div className="mb-2.5 flex items-center gap-2 text-[9px] font-semibold uppercase tracking-[.13em] text-acid"><span className="h-1.5 w-1.5 rounded-full bg-acid" />{eyebrow}</div>
      <h1 className="text-[1.65rem] font-semibold leading-tight tracking-[-.045em] text-slate-900 sm:text-[2rem]">{title}</h1>
      <p className="mt-2 max-w-2xl text-[12px] leading-5 text-slate-600">{description}</p>
    </div>
    {action && <div className="shrink-0">{action}</div>}
  </header>
}
