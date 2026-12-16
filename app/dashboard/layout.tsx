import { Suspense, type ReactNode } from 'react'
import { redirect } from 'next/navigation'
import { CreateCompany } from '@/components/auth/create-company'
import { SignOutButton } from '@/components/auth/sign-out-button'
import { Sidebar } from '@/components/Sidebar'
import { DashboardShell, type DashboardMembership } from '@/components/dashboard/shell'
import { createServerSupabase } from '@/lib/supabase/server'
import type { OrgRole } from '@/types/database'

export const dynamic = 'force-dynamic'

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const supabase = await createServerSupabase()
  if (!supabase) redirect('/login')

  const { data, error } = await supabase.auth.getUser()
  if (error || !data.user) redirect('/login')

  const { data: memberRows, error: memberError } = await supabase
    .from('org_members')
    .select('role, organization_id')
    .eq('user_id', data.user.id)

  let memberships: DashboardMembership[] = []
  let organizationError: string | null = null

  if (!memberError && memberRows && memberRows.length > 0) {
    const { data: organizations, error: orgError } = await supabase
      .from('organizations')
      .select('id, name')
      .in(
        'id',
        memberRows.map((member) => member.organization_id),
      )

    if (orgError) {
      organizationError = orgError.message
    } else {
      memberships = memberRows
        .map((member) => ({
          organizationId: member.organization_id,
          organizationName:
            organizations?.find((organization) => organization.id === member.organization_id)?.name ??
            'Organisation',
          role: member.role as OrgRole,
        }))
        .sort((left, right) => left.organizationName.localeCompare(right.organizationName, 'fr'))
    }
  }

  if (memberError || organizationError || memberships.length === 0) {
    return (
      <>
        <div className="mx-auto flex w-full max-w-[1120px] items-center justify-end gap-3 px-5 pt-5 text-sm text-muted">
          <span className="truncate">{data.user.email}</span>
          <SignOutButton />
        </div>
        {memberError || organizationError ? (
          <p className="mx-auto mt-6 max-w-[1120px] px-5 text-sm text-[#8d2b2b]">
            {memberError?.message ?? organizationError}
          </p>
        ) : (
          <CreateCompany />
        )}
      </>
    )
  }

  return (
    <Suspense>
      <DashboardShell email={data.user.email ?? ''} memberships={memberships}>
        <div className="flex min-h-screen bg-[#F7F6F1]">
          <Sidebar />
          <div className="min-w-0 flex-1">{children}</div>
        </div>
      </DashboardShell>
    </Suspense>
  )
}
