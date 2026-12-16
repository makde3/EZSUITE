import type { ReactNode } from 'react'
import { EzLogo } from '@/components/EzLogo'

export function PageHeader({
  eyebrow,
  title,
  description,
  action,
  actions,
}: {
  eyebrow: string
  title: string
  description?: string
  action?: ReactNode
  actions?: ReactNode
}) {
  const slot = action ?? actions

  return (
    <header>
      <EzLogo tone="navy" />
      <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#0F2D46]">
            <span className="h-2 w-2 rounded-full bg-[#F4C430]" aria-hidden />
            {eyebrow}
          </p>
          <h1 className="mt-1 text-2xl font-bold text-[#0F2D46]">{title}</h1>
          {description ? <p className="mt-1 text-sm text-slate-500">{description}</p> : null}
        </div>
        {slot ? <div className="flex flex-wrap items-center gap-2">{slot}</div> : null}
      </div>
    </header>
  )
}
