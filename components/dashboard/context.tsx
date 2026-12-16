'use client'

import { createContext, useContext, useState, type ReactNode } from 'react'
import type { OrgRole } from '@/types/database'

export type DashboardMembership = {
  organizationId: string
  organizationName: string
  role: OrgRole
}

type DashboardContextValue = {
  email: string
  memberships: DashboardMembership[]
  membership: DashboardMembership
  setOrganizationId: (organizationId: string) => void
}

const DashboardContext = createContext<DashboardContextValue | null>(null)

export function useDashboard() {
  const value = useContext(DashboardContext)
  if (!value) throw new Error('La navigation du dashboard est absente.')
  return value
}

export function DashboardProvider({
  email,
  memberships,
  children,
}: {
  email: string
  memberships: DashboardMembership[]
  children: ReactNode
}) {
  const [organizationId, setOrganizationId] = useState(memberships[0]?.organizationId ?? '')
  const membership = memberships.find((item) => item.organizationId === organizationId) ?? memberships[0]
  if (!membership) return null

  return (
    <DashboardContext.Provider value={{ email, memberships, membership, setOrganizationId }}>
      {children}
    </DashboardContext.Provider>
  )
}
