import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import * as React from 'react'
import { cn } from '@/lib/utils'

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap text-sm font-semibold transition disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        primary: 'rounded-xl bg-[#F4C430] px-4 py-2 text-[#0F2D46] hover:brightness-95',
        secondary: 'rounded-xl border border-[#E2E0D8] bg-white px-4 py-2 text-[#0F2D46] hover:bg-[#F7F6F1]',
        ghost: 'rounded-xl px-4 py-2 text-[#0F2D46] hover:bg-[#F7F6F1]',
        danger: 'rounded-xl border border-[#e4c8c4] bg-[#f8e6e4] px-4 py-2 text-[#8d2b2b] hover:bg-[#f3d7d4]',
      },
      size: {
        default: 'min-h-10',
        sm: 'h-8 px-3 text-xs',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'default',
    },
  },
)

export function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : 'button'
  return <Comp className={cn(buttonVariants({ variant, size }), className)} {...props} />
}
