'use client'

import { useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { getBrowserSupabase } from '@/lib/supabase/browser'

export function SignOutButton({
  className,
  label = 'Se déconnecter',
  icon,
}: {
  className?: string
  label?: string
  icon?: ReactNode
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)

  async function signOut() {
    const supabase = getBrowserSupabase()
    if (!supabase) {
      router.replace('/login')
      return
    }
    setBusy(true)
    await supabase.auth.signOut()
    router.replace('/login')
    router.refresh()
  }

  if (icon) {
    return (
      <button type="button" className={className} disabled={busy} onClick={() => void signOut()}>
        {icon}
        {label}
      </button>
    )
  }

  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      className={className}
      disabled={busy}
      onClick={() => void signOut()}
    >
      {label}
    </Button>
  )
}
