'use client'

import { usePathname, useSearchParams } from 'next/navigation'
import { useEffect, useState, type ReactNode } from 'react'
import { Menu, X } from 'lucide-react'
import { Sidebar } from '@/components/Sidebar'
import { DashboardProvider, useDashboard, type DashboardMembership } from '@/components/dashboard/context'
import { OnboardingProvider } from '@/components/onboarding/context'
import { OnboardingChecklist } from '@/components/onboarding/checklist'

export type { DashboardMembership }
export { useDashboard } from '@/components/dashboard/context'

export function DashboardShell({
  email,
  memberships,
  children,
}: {
  email: string
  memberships: DashboardMembership[]
  children: ReactNode
}) {
  return (
    <DashboardProvider email={email} memberships={memberships}>
      <OnboardingProvider>
        <DashboardFrame>{children}</DashboardFrame>
      </OnboardingProvider>
    </DashboardProvider>
  )
}

function DashboardFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [menuOpen, setMenuOpen] = useState(false)

  useEffect(() => {
    setMenuOpen(false)
  }, [pathname, searchParams])

  return (
    <>
      <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-[#E2E0D8] bg-[#F7F6F1] px-4 py-3 md:hidden">
        <MobileOrgName />
        <button
          type="button"
          aria-expanded={menuOpen}
          aria-label="Ouvrir le menu"
          onClick={() => setMenuOpen(true)}
          className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#E2E0D8] bg-white text-[#0F2D46]"
        >
          <Menu className="h-4 w-4" />
        </button>
      </header>
      {menuOpen ? (
        <div className="fixed inset-0 z-30 md:hidden">
          <button
            type="button"
            aria-label="Fermer le menu"
            className="absolute inset-0 bg-[#0F2D46]/30"
            onClick={() => setMenuOpen(false)}
          />
          <div className="absolute inset-y-0 left-0">
            <button
              type="button"
              aria-label="Fermer le menu"
              onClick={() => setMenuOpen(false)}
              className="absolute right-2 top-3 z-10 inline-flex h-8 w-8 items-center justify-center rounded-lg text-white"
            >
              <X className="h-4 w-4" />
            </button>
            <Sidebar variant="drawer" />
          </div>
        </div>
      ) : null}
      {children}
      <OnboardingChecklist />
    </>
  )
}

function MobileOrgName() {
  const { membership } = useDashboard()
  return <p className="truncate text-sm font-semibold text-[#0F2D46]">{membership.organizationName}</p>
}
