'use client'

import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { setAbsenceStatus, upsertAbsences, type PeopleCatalog, type PeopleClient } from '@/lib/people/data'
import { currentAssignment } from '@/lib/people/assignment'
import { eachIsoDate, formatIsoFr, isWeekend, shiftIsoDate, todayIso } from '@/lib/people/dates'
import { parseHours } from '@/lib/people/hr-file'
import { ABSENCE_TYPES, controlClass } from '@/lib/people/labels'

const STATUS_LABEL = { approved: 'Validée', pending: 'En attente', cancelled: 'Annulée' } as const

type Group = {
  agentId: string
  type: string
  status: string
  dayPart: string
  hours: number
  start: string
  end: string
  ids: string[]
  businessDays: number
}

type AbsenceRow = {
  id: string
  agentId: string
  date: string
  absenceType: string
  hours: number
  status: string
  dayPart: string
}

function groupAbsences(rows: AbsenceRow[]): Group[] {
  const sorted = [...rows].sort(
    (left, right) =>
      left.agentId.localeCompare(right.agentId) ||
      left.absenceType.localeCompare(right.absenceType) ||
      left.status.localeCompare(right.status) ||
      left.date.localeCompare(right.date),
  )
  const groups: Group[] = []
  for (const row of sorted) {
    const last = groups[groups.length - 1]
    const continues =
      last &&
      last.agentId === row.agentId &&
      last.type === row.absenceType &&
      last.status === row.status &&
      last.dayPart === row.dayPart &&
      last.hours === row.hours &&
      shiftIsoDate(last.end, 1) === row.date
    if (continues && row.date > last.end) {
      last.end = row.date
      last.ids.push(row.id)
      if (!isWeekend(row.date)) last.businessDays += row.dayPart === 'full' ? 1 : 0.5
    } else {
      groups.push({
        agentId: row.agentId,
        type: row.absenceType,
        status: row.status,
        dayPart: row.dayPart,
        hours: row.hours,
        start: row.date,
        end: row.date,
        ids: [row.id],
        businessDays: isWeekend(row.date) ? 0 : row.dayPart === 'full' ? 1 : 0.5,
      })
    }
  }
  return groups.sort((left, right) => right.start.localeCompare(left.start))
}

export function AbsencesTab({
  supabase,
  organizationId,
  catalog,
  canWrite,
}: {
  supabase: PeopleClient
  organizationId: string
  catalog: PeopleCatalog
  canWrite: boolean
}) {
  const [rows, setRows] = useState<AbsenceRow[]>([])
  const [teamId, setTeamId] = useState('')
  const [status, setStatus] = useState('')
  const [agentId, setAgentId] = useState('')
  const [type, setType] = useState<(typeof ABSENCE_TYPES)[number]>('CP')
  const [start, setStart] = useState(todayIso())
  const [end, setEnd] = useState(todayIso())
  const [hours, setHours] = useState('7.5')
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const today = todayIso()

  async function reload() {
    const full = await supabase
      .from('agent_absences')
      .select('id, agent_id, date, absence_type, hours, status, day_part')
      .eq('organization_id', organizationId)
      .order('date', { ascending: false })
    const source = full.error && /does not exist|schema cache/i.test(full.error.message)
      ? await supabase
          .from('agent_absences')
          .select('id, agent_id, date, absence_type, hours')
          .eq('organization_id', organizationId)
          .order('date', { ascending: false })
      : full
    if (source.error) {
      setError(source.error.message)
      return
    }
    setError(full.error ? 'Appliquez la migration 004 pour valider ou annuler les demandes.' : null)
    setRows(
      (source.data ?? []).map((row) => ({
        id: row.id,
        date: row.date,
        absenceType: row.absence_type,
        hours: Number(row.hours),
        status: 'status' in row && typeof row.status === 'string' ? row.status : 'approved',
        dayPart: 'day_part' in row && typeof row.day_part === 'string' ? row.day_part : 'full',
        agentId: row.agent_id,
      })),
    )
  }

  useEffect(() => {
    void reload()
  }, [organizationId, supabase])

  const groups = useMemo(() => groupAbsences(rows), [rows])
  const visible = groups.filter((group) => {
    if (status && group.status !== status) return false
    if (!teamId) return true
    const current = currentAssignment(catalog.assignments, group.agentId, today)
    return current?.teamId === teamId
  })
  const activeToday = rows.filter((row) => row.status === 'approved' && row.date === today).length
  const businessTotal = groups.filter((group) => group.status === 'approved').reduce((sum, group) => sum + group.businessDays, 0)
  const pending = groups.filter((group) => group.status === 'pending').length

  async function declareAbsence() {
    const parsed = parseHours(hours, Number.NaN)
    if (!agentId || !parsed || parsed > 24) {
      setError('Choisissez un agent et des heures valides.')
      return
    }
    const dates = eachIsoDate(start, end, true)
    setError(null)
    try {
      await upsertAbsences(supabase, {
        organizationId,
        agentId,
        dates,
        absenceType: type,
        hours: parsed,
        status: 'pending',
        dayPart: 'full',
      })
      setOpen(false)
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Déclaration impossible.')
    }
  }

  async function update(ids: string[], next: 'approved' | 'cancelled') {
    await setAbsenceStatus(supabase, organizationId, ids, next)
    await reload()
  }

  return (
    <div className="mt-6 grid gap-4">
      <div className="flex justify-end">
        <Button type="button" disabled={!canWrite} onClick={() => setOpen((value) => !value)}>
          + Déclarer une absence
        </Button>
      </div>
      {open ? (
        <div className="grid gap-3 rounded-2xl border border-[#E2E0D8] bg-white p-4 md:grid-cols-5">
          <select className={controlClass} value={agentId} onChange={(event) => setAgentId(event.target.value)}>
            <option value="">Agent</option>
            {catalog.agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.fullName}
              </option>
            ))}
          </select>
          <select className={controlClass} value={type} onChange={(event) => setType(event.target.value as (typeof ABSENCE_TYPES)[number])}>
            {ABSENCE_TYPES.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
          <input type="date" className={controlClass} value={start} onChange={(event) => setStart(event.target.value)} />
          <input type="date" className={controlClass} value={end} onChange={(event) => setEnd(event.target.value)} />
          <Input value={hours} onChange={(event) => setHours(event.target.value)} />
          <Button type="button" className="md:col-span-5 md:justify-self-end" onClick={() => void declareAbsence()}>
            Enregistrer
          </Button>
        </div>
      ) : null}
      {error ? <p className="rounded-2xl bg-[#f8e6e4] px-4 py-3 text-sm text-[#8d2b2b]">{error}</p> : null}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {[
          ['Absences actives aujourd’hui', String(activeToday)],
          ['Jours d’absence cumulés', String(businessTotal)],
          ['Demandes en attente', String(pending)],
        ].map(([label, value]) => (
          <article key={label} className="rounded-2xl border border-[#E2E0D8] bg-white p-5">
            <p className="text-sm font-medium text-slate-500">{label}</p>
            <p className="text-3xl font-bold text-[#0F2D46]">{value}</p>
            <p className="text-xs text-slate-400">Jours ouvrés, hors week-end</p>
          </article>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <select className={`${controlClass} max-w-xs`} value={teamId} onChange={(event) => setTeamId(event.target.value)}>
          <option value="">Toutes les équipes</option>
          {catalog.teams.map((team) => (
            <option key={team.id} value={team.id}>
              {team.name}
            </option>
          ))}
        </select>
        <select className={`${controlClass} max-w-xs`} value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">Tous les statuts</option>
          <option value="approved">Validée</option>
          <option value="pending">En attente</option>
          <option value="cancelled">Annulée</option>
        </select>
      </div>
      <section className="overflow-x-auto rounded-2xl border border-[#E2E0D8] bg-white">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="border-b border-[#E2E0D8] text-xs font-semibold uppercase tracking-wider text-slate-400">
            <tr>
              <th className="px-4 py-3">Agent</th>
              <th className="px-3 py-3">Type</th>
              <th className="px-3 py-3">Période</th>
              <th className="px-3 py-3">Durée</th>
              <th className="px-3 py-3">Statut</th>
              <th className="px-3 py-3">Actions</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((group) => {
              const agent = catalog.agents.find((item) => item.id === group.agentId)
              return (
                <tr key={group.ids[0]} className="border-b border-line last:border-0">
                  <td className="px-4 py-3">{agent?.fullName ?? 'Agent'}</td>
                  <td className="px-3 py-3">{group.type}</td>
                  <td className="px-3 py-3">
                    {formatIsoFr(group.start)}
                    {group.end === group.start ? '' : ` → ${formatIsoFr(group.end)}`}
                  </td>
                  <td className="px-3 py-3">{group.businessDays} j. ouvrés</td>
                  <td className="px-3 py-3">{STATUS_LABEL[group.status as keyof typeof STATUS_LABEL] ?? group.status}</td>
                  <td className="px-3 py-3">
                    {canWrite && group.status === 'pending' ? (
                      <span className="flex gap-2">
                        <Button type="button" size="sm" onClick={() => void update(group.ids, 'approved')}>
                          Valider
                        </Button>
                        <Button type="button" size="sm" variant="secondary" onClick={() => void update(group.ids, 'cancelled')}>
                          Annuler
                        </Button>
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </section>
    </div>
  )
}
