import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return (
    <input
      className={cn(
        'h-10 w-full rounded-xl border border-line bg-card px-3 text-sm text-ink outline-none transition placeholder:text-[#a39c92] focus:border-accent',
        className,
      )}
      {...props}
    />
  )
}
