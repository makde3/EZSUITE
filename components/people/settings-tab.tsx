'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { frenchHolidays } from '@/lib/people/holidays'
import { UPSERT_CONFLICT, type OrgRole } from '@/types/database'
import type { PeopleClient } from '@/lib/people/data'

const ROLE_LABEL: Record<OrgRole, string> = {
  owner: 'Propriétaire',
  admin: 'Admin',
  manager: 'Manager',
  viewer: 'Lecteur',
}

export function SettingsTab({
  supabase,
  organizationId,
  canAdmin,
  onChanged,
}: {
  supabase: PeopleClient
  organizationId: string
  canAdmin: boolean
  onChanged: () => Promise<void>
}) {
  const [members, setMembers] = useState<{ id: string; userId: string; role: OrgRole }[]>([])
  const [holidays, setHolidays] = useState<{ id: string; date: string; name: string; unworked: boolean }[]>([])
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function reload() {
    const [memberRows, holidayRows] = await Promise.all([
      supabase.from('org_members').select('id, user_id, role').eq('organization_id', organizationId),
      supabase.from('org_holidays').select('id, date, name, is_unworked').eq('organization_id', organizationId).order('date'),
    ])
    if (memberRows.error || holidayRows.error) {
      setError(memberRows.error?.message ?? holidayRows.error?.message ?? 'Lecture impossible.')
      return
    }
    setMembers((memberRows.data ?? []).map((row) => ({ id: row.id, userId: row.user_id, role: row.role })))
    setHolidays(
      (holidayRows.data ?? []).map((row) => ({
        id: row.id,
        date: row.date,
        name: row.name,
        unworked: row.is_unworked,
      })),
    )
  }

  useEffect(() => {
    void reload()
  }, [organizationId, supabase])

  async function changeRole(id: string, role: OrgRole) {
    const { error: updateError } = await supabase.from('org_members').update({ role }).eq('id', id)
    if (updateError) {
      setError(updateError.message)
      return
    }
    await reload()
  }

  async function generateHolidays() {
    const rows = [2026, 2027].flatMap((year) =>
      frenchHolidays(year).map((holiday) => ({
        organization_id: organizationId,
        date: holiday.date,
        name: holiday.name,
        is_unworked: true,
      })),
    )
    const { error: saveError } = await supabase.from('org_holidays').upsert(rows, { onConflict: UPSERT_CONFLICT.orgHolidays })
    if (saveError) {
      setError(saveError.message)
      return
    }
    setMessage('Fériés 2026-2027 générés, tous chômés.')
    await reload()
  }

  async function toggleHoliday(id: string, unworked: boolean) {
    const { error: saveError } = await supabase.from('org_holidays').update({ is_unworked: unworked }).eq('id', id)
    if (saveError) setError(saveError.message)
    else await reload()
  }

  async function loadDemo() {
    const team = await supabase
      .from('teams')
      .upsert(
        { organization_id: organizationId, code: 'DEMO', name: 'Équipe démo' },
        { onConflict: 'organization_id,code' },
      )
      .select('id')
      .single()
    if (team.error || !team.data) {
      setError(team.error?.message ?? 'Équipe démo impossible.')
      return
    }
    const { error: agentError } = await supabase.from('agents').upsert(
      [
        { code: 'DEMO-001', name: 'Camille Martin' },
        { code: 'DEMO-002', name: 'Noah Bernard' },
      ].map((agent) => ({
        organization_id: organizationId,
        employee_code: agent.code,
        full_name: agent.name,
        weekly_contract_hours: 35,
        status: 'active' as const,
        needs_completion: false,
        contract_type: 'CDI',
        productive_rate: 100,
        site: 'Siège',
      })),
      { onConflict: UPSERT_CONFLICT.agents },
    )
    if (agentError) {
      setError(agentError.message)
      return
    }
    setMessage('Données de test chargées (DEMO-001, DEMO-002).')
    await onChanged()
  }

  async function resetDemo() {
    const { data } = await supabase
      .from('agents')
      .select('id')
      .eq('organization_id', organizationId)
      .like('employee_code', 'DEMO-%')
    const ids = (data ?? []).map((row) => row.id)
    if (ids.length > 0) {
      await supabase.from('agent_schedules').delete().eq('organization_id', organizationId).in('agent_id', ids)
      await supabase.from('agent_absences').delete().eq('organization_id', organizationId).in('agent_id', ids)
      await supabase.from('agent_assignments').delete().eq('organization_id', organizationId).in('agent_id', ids)
      await supabase.from('agent_skills').delete().eq('organization_id', organizationId).in('agent_id', ids)
      const removed = await supabase.from('agents').delete().eq('organization_id', organizationId).in('id', ids)
      if (removed.error) {
        setError(removed.error.message)
        return
      }
    }
    await supabase.from('teams').delete().eq('organization_id', organizationId).eq('code', 'DEMO')
    setMessage('Données de test retirées.')
    await onChanged()
  }

  return (
    <div className="mt-6 grid gap-4">
      {error ? <p className="rounded-2xl bg-[#f8e6e4] px-4 py-3 text-sm text-[#8d2b2b]">{error}</p> : null}
      {message ? <p className="rounded-2xl bg-[#e5f4ef] px-4 py-3 text-sm text-[#0c5c48]">{message}</p> : null}
      <section className="rounded-3xl border border-line bg-card p-5">
        <h2 className="font-display text-lg font-semibold">Membres et rôles</h2>
        <ul className="mt-3 grid gap-2">
          {members.map((member) => (
            <li key={member.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="font-mono text-xs">{member.userId.slice(0, 8)}</span>
              <select
                className="h-9 rounded-xl border border-line bg-card px-3"
                value={member.role}
                disabled={!canAdmin}
                onChange={(event) => void changeRole(member.id, event.target.value as OrgRole)}
              >
                {Object.entries(ROLE_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </li>
          ))}
        </ul>
      </section>
      <section className="rounded-3xl border border-line bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-semibold">Jours fériés</h2>
          <Button type="button" disabled={!canAdmin} onClick={() => void generateHolidays()}>
            Générer les fériés 2026-2027
          </Button>
        </div>
        <ul className="mt-3 grid gap-2">
          {holidays.map((holiday) => (
            <li key={holiday.id} className="flex items-center justify-between gap-3 text-sm">
              <span>
                {holiday.date} · {holiday.name}
              </span>
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={holiday.unworked}
                  onChange={(event) => void toggleHoliday(holiday.id, event.target.checked)}
                />
                Férié chômé
              </label>
            </li>
          ))}
        </ul>
      </section>
      <section className="rounded-3xl border border-line bg-card p-5">
        <h2 className="font-display text-lg font-semibold">Jeu de démonstration</h2>
        <p className="mt-1 text-sm text-muted">Charge ou retire uniquement les matricules DEMO- et l’équipe DEMO.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="button" disabled={!canAdmin} onClick={() => void loadDemo()}>
            Charger données de test
          </Button>
          <Button type="button" variant="secondary" disabled={!canAdmin} onClick={() => void resetDemo()}>
            Reset
          </Button>
        </div>
      </section>
    </div>
  )
}
