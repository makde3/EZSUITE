'use client'

import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { computeCapacity, enumeratePeriod, formatFte, formatRate, type CapacityActivity } from '@/lib/people/capacity'
import type { PeopleCatalog, PeopleClient } from '@/lib/people/data'
import { currentAssignment } from '@/lib/people/assignment'
import { endOfMonth, endOfWeek, formatIsoFr, shiftIsoDate, startOfMonth, startOfWeek, todayIso } from '@/lib/people/dates'
import { controlClass } from '@/lib/people/labels'

type Mode = 'week' | 'month' | 'range'

function asActivities(value: unknown): CapacityActivity[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const record = item as { code?: unknown; minutes?: unknown }
    if (typeof record.code !== 'string') return []
    const minutes = Number(record.minutes)
    return Number.isFinite(minutes) ? [{ code: record.code, minutes }] : []
  })
}

export function CockpitTab({
  supabase,
  organizationId,
  catalog,
}: {
  supabase: PeopleClient
  organizationId: string
  catalog: PeopleCatalog
}) {
  const [mode, setMode] = useState<Mode>('week')
  const [anchor, setAnchor] = useState(todayIso())
  const [rangeStart, setRangeStart] = useState(startOfWeek(todayIso()))
  const [rangeEnd, setRangeEnd] = useState(endOfWeek(todayIso()))
  const [standardDayHours, setStandardDayHours] = useState(7.5)
  const [absences, setAbsences] = useState<{ agentId: string; date: string; hours: number; status: string }[]>([])
  const [schedules, setSchedules] = useState<
    {
      agentId: string
      date: string
      shiftCode: string
      startTime: string | null
      endTime: string | null
      breakStart: string | null
      breakEnd: string | null
      activities: CapacityActivity[]
    }[]
  >([])
  const [holidays, setHolidays] = useState<{ date: string; unworked: boolean }[]>([])
  const [offFlowCodes, setOffFlowCodes] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)

  const period = useMemo(() => {
    if (mode === 'month') return { start: startOfMonth(anchor), end: endOfMonth(anchor) }
    if (mode === 'range') {
      const end = rangeEnd < rangeStart ? rangeStart : rangeEnd
      const capped = enumeratePeriod(rangeStart, end).slice(0, 35)
      return { start: capped[0] ?? rangeStart, end: capped[capped.length - 1] ?? rangeStart }
    }
    return { start: startOfWeek(anchor), end: endOfWeek(anchor) }
  }, [anchor, mode, rangeEnd, rangeStart])

  useEffect(() => {
    let cancelled = false
    async function load() {
      const [org, absenceRows, scheduleRows, holidayRows, codes] = await Promise.all([
        supabase.from('organizations').select('standard_day_hours').eq('id', organizationId).single(),
        supabase
          .from('agent_absences')
          .select('agent_id, date, hours, status')
          .eq('organization_id', organizationId)
          .gte('date', period.start)
          .lte('date', period.end),
        supabase
          .from('agent_schedules')
          .select('agent_id, date, shift_code, start_time, end_time, break_start, break_end, intraday_activities')
          .eq('organization_id', organizationId)
          .gte('date', period.start)
          .lte('date', period.end),
        supabase.from('org_holidays').select('date, is_unworked').eq('organization_id', organizationId),
        supabase.from('wfm_activity_codes').select('code, is_productive').eq('organization_id', organizationId),
      ])
      if (cancelled) return
      const failure = [org.error, absenceRows.error, scheduleRows.error, holidayRows.error, codes.error].find(Boolean)
      const blocked = failure && !/does not exist|schema cache/i.test(failure.message)
      if (blocked) {
        setError(failure.message)
        return
      }
      setError(
        failure
          ? 'Appliquez la migration 004 pour activer les fériés, les plannings et la démarque.'
          : null,
      )
      setStandardDayHours(Number(org.data?.standard_day_hours ?? 7.5))
      setAbsences(
        (absenceRows.data ?? []).map((row) => ({
          agentId: row.agent_id,
          date: row.date,
          hours: Number(row.hours),
          status: row.status,
        })),
      )
      setSchedules(
        (scheduleRows.data ?? []).map((row) => ({
          agentId: row.agent_id,
          date: row.date,
          shiftCode: row.shift_code,
          startTime: row.start_time,
          endTime: row.end_time,
          breakStart: row.break_start,
          breakEnd: row.break_end,
          activities: asActivities(row.intraday_activities),
        })),
      )
      setHolidays((holidayRows.data ?? []).map((row) => ({ date: row.date, unworked: row.is_unworked })))
      setOffFlowCodes((codes.data ?? []).filter((row) => !row.is_productive).map((row) => row.code))
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [organizationId, period.end, period.start, supabase])

  const today = todayIso()
  const snapshot = computeCapacity({
    agents: catalog.agents.map((agent) => ({
      id: agent.id,
      weeklyContractHours: agent.weeklyContractHours,
      productiveRate: agent.productiveRate,
      active: agent.status === 'active',
      skillIds: catalog.agentSkills.filter((row) => row.agentId === agent.id).map((row) => row.skillId),
      teamId: currentAssignment(catalog.assignments, agent.id, today)?.teamId ?? null,
    })),
    absences,
    schedules,
    holidays,
    offFlowCodes: new Set(offFlowCodes),
    skillActivityIds: new Map(catalog.skills.map((skill) => [skill.id, skill.activityId])),
    dates: enumeratePeriod(period.start, period.end),
    standardDayHours,
  })

  const cards = [
    ['ETP brut total', formatFte(snapshot.grossFte), 'Somme des contrats actifs / 35 h'],
    ['ETP net disponible', formatFte(snapshot.netFte), 'Après absences validées et démarque'],
    ['Taux de démarque', formatRate(snapshot.shrinkageRate), 'Hors-flux / ETP brut'],
    ['Taux d’absentéisme', formatRate(snapshot.absenteeismRate), 'Absences validées / ETP brut'],
    ['Couverture pause déjeuner', formatRate(snapshot.lunchCoverage), 'Présence minimale entre 12 h et 14 h'],
    ['Indice de polyvalence', formatRate(snapshot.versatility), 'Agents avec au moins 2 skills'],
  ] as const

  return (
    <div className="mt-6 grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-grid grid-flow-col rounded-full border border-[#E2E0D8] bg-white p-1">
          {(['week', 'month', 'range'] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setMode(value)}
              className={`rounded-full px-4 py-1.5 text-sm ${
                mode === value ? 'bg-[#F4C430] font-semibold text-[#0F2D46]' : 'text-[#0F2D46]'
              }`}
            >
              {value === 'week' ? 'Semaine' : value === 'month' ? 'Mois' : 'Plage libre'}
            </button>
          ))}
        </div>
        {mode !== 'range' ? (
          <span className="ml-2 flex items-center gap-1">
            <Button type="button" variant="secondary" size="sm" onClick={() => setAnchor(shiftIsoDate(anchor, mode === 'week' ? -7 : -32))}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="px-2 text-sm">
              {formatIsoFr(period.start)} – {formatIsoFr(period.end)}
            </span>
            <Button type="button" variant="secondary" size="sm" onClick={() => setAnchor(shiftIsoDate(anchor, mode === 'week' ? 7 : 32))}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </span>
        ) : (
          <span className="flex flex-wrap items-center gap-2">
            <input type="date" className={controlClass} value={rangeStart} onChange={(event) => setRangeStart(event.target.value)} />
            <input type="date" className={controlClass} value={rangeEnd} onChange={(event) => setRangeEnd(event.target.value)} />
            <span className="text-xs text-muted">35 jours maximum</span>
          </span>
        )}
      </div>
      {error ? <p className="rounded-2xl bg-[#f8e6e4] px-4 py-3 text-sm text-[#8d2b2b]">{error}</p> : null}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {cards.map(([label, value, hint]) => (
          <article key={label} className="rounded-2xl border border-[#E2E0D8] bg-white p-5">
            <p className="text-sm font-medium text-slate-500">{label}</p>
            <p className="text-3xl font-bold text-[#0F2D46]">{value}</p>
            <p className="text-xs text-slate-400">{hint}</p>
          </article>
        ))}
      </div>
      <section className="overflow-x-auto rounded-2xl border border-[#E2E0D8] bg-white">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="border-b border-[#E2E0D8] text-xs font-semibold uppercase tracking-wider text-slate-400">
            <tr>
              <th className="px-4 py-3">Équipe</th>
              <th className="px-4 py-3">Skill</th>
              <th className="px-4 py-3">ETP net</th>
            </tr>
          </thead>
          <tbody>
            {snapshot.byTeamSkill.length === 0 ? (
              <tr>
                <td colSpan={3} className="px-4 py-6 text-muted">
                  Aucun ETP net sur cette période.
                </td>
              </tr>
            ) : null}
            {snapshot.byTeamSkill
              .sort((left, right) => right.netFte - left.netFte)
              .map((row) => (
                <tr key={`${row.teamId}-${row.skillId}`} className="border-b border-line last:border-0">
                  <td className="px-4 py-3">{catalog.teams.find((team) => team.id === row.teamId)?.name ?? 'Sans équipe'}</td>
                  <td className="px-4 py-3">{catalog.skills.find((skill) => skill.id === row.skillId)?.code ?? 'Sans skill'}</td>
                  <td className="px-4 py-3 font-mono">{formatFte(row.netFte)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </section>
    </div>
  )
}
