import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export function Badge({
  className,
  tone = 'neutral',
  ...props
}: ComponentProps<'span'> & { tone?: 'neutral' | 'accent' | 'warn' }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium',
        tone === 'accent' && 'bg-emerald-50 px-2.5 py-0.5 font-semibold text-emerald-700',
        tone === 'warn' && 'bg-[#f8ead7] text-[#8a4b12]',
        tone === 'neutral' && 'bg-[#efeae1] text-[#4d473f]',
        className,
      )}
      {...props}
    />
  )
}
