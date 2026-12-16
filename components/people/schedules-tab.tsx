'use client'

import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { computeCapacity, enumeratePeriod, formatFte, type CapacityActivity } from '@/lib/people/capacity'
import { currentAssignment } from '@/lib/people/assignment'
import type { PeopleCatalog, PeopleClient } from '@/lib/people/data'
import { endOfWeek, formatIsoFr, isWeekend, shiftIsoDate, startOfWeek, todayIso } from '@/lib/people/dates'
import { parseWorkbook } from '@/lib/data-hub/parse-file'
import { controlClass } from '@/lib/people/labels'
import type { Json } from '@/types/database'

const DAYS = ['LUN', 'MAR', 'MER', 'JEU', 'VEN', 'SAM', 'DIM']

type Schedule = {
  id: string
  agentId: string
  date: string
  shiftCode: string
  startTime: string | null
  endTime: string | null
  breakStart: string | null
  breakEnd: string | null
  activities: CapacityActivity[]
}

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

function formatSpan(minutes: number) {
  if (minutes % 60 === 0) return `${minutes / 60}h`
  return `${minutes}m`
}

export function SchedulesTab({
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
  const [anchor, setAnchor] = useState(todayIso())
  const [rows, setRows] = useState<Schedule[]>([])
  const [openSummary, setOpenSummary] = useState(false)
  const [modelsOpen, setModelsOpen] = useState(false)
  const [cell, setCell] = useState<{ agentId: string; date: string } | null>(null)
  const [activityCode, setActivityCode] = useState('ENT')
  const [minutes, setMinutes] = useState('45')
  const [error, setError] = useState<string | null>(null)
  const [offFlow, setOffFlow] = useState<string[]>([])
  const start = startOfWeek(anchor)
  const dates = enumeratePeriod(start, endOfWeek(anchor))

  async function reload() {
    const { data, error: loadError } = await supabase
      .from('agent_schedules')
      .select('id, agent_id, date, shift_code, start_time, end_time, break_start, break_end, intraday_activities')
      .eq('organization_id', organizationId)
      .gte('date', start)
      .lte('date', endOfWeek(anchor))
    if (loadError) {
      setError(
        /does not exist|schema cache/i.test(loadError.message)
          ? 'Appliquez la migration 004 pour enregistrer les plannings.'
          : loadError.message,
      )
      setRows([])
      return
    }
    setRows(
      (data ?? []).map((row) => ({
        id: row.id,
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
    const codes = await supabase.from('wfm_activity_codes').select('code, is_productive').eq('organization_id', organizationId)
    setOffFlow((codes.data ?? []).filter((row) => !row.is_productive).map((row) => row.code))
  }

  useEffect(() => {
    void reload()
  }, [organizationId, start, supabase])

  async function writeSchedules(
    items: {
      agent_id: string
      date: string
      shift_code: string
      start_time: string | null
      end_time: string | null
      break_start: string | null
      break_end: string | null
      intraday_activities?: Json
    }[],
  ) {
    const { error: rpcError } = await supabase.rpc('upsert_agent_schedules', {
      p_rows: items.map((item) => ({
        organization_id: organizationId,
        ...item,
        intraday_activities: item.intraday_activities ?? [],
      })) as Json,
    })
    if (rpcError) throw new Error(rpcError.message)
    await reload()
  }

  async function applyPattern(rotateBreaks: boolean) {
    const active = catalog.agents.filter((agent) => agent.status === 'active')
    const items = active.flatMap((agent, index) =>
      dates.map((date) => {
        const closed = isWeekend(date)
        const afternoon = rotateBreaks && index % 2 === 1
        return {
          agent_id: agent.id,
          date,
          shift_code: closed ? 'FERM' : 'OUV',
          start_time: closed ? null : '09:00',
          end_time: closed ? null : '17:00',
          break_start: closed ? null : afternoon ? '13:00' : '12:00',
          break_end: closed ? null : afternoon ? '14:00' : '13:00',
          intraday_activities: [] as Json,
        }
      }),
    )
    try {
      await writeSchedules(items)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Génération impossible.')
    }
  }

  async function importFile(file: File) {
    const sheet = await parseWorkbook(file)
    const header = (name: string) => sheet.headers.find((item) => item.toLowerCase().includes(name))
    const matricule = header('matricule')
    const date = header('date')
    const shift = header('shift') ?? header('code')
    if (!matricule || !date || !shift) {
      setError('Colonnes attendues : matricule, date, shift.')
      return
    }
    const byCode = new Map(catalog.agents.map((agent) => [agent.employeeCode.toLowerCase(), agent.id]))
    const items = sheet.rows.flatMap((row) => {
      const agentId = byCode.get((row[matricule] ?? '').trim().toLowerCase())
      if (!agentId || !row[date]) return []
      return [
        {
          agent_id: agentId,
          date: row[date].slice(0, 10),
          shift_code: (row[shift] ?? 'OUV').trim() || 'OUV',
          start_time: row[header('debut') ?? ''] || null,
          end_time: row[header('fin') ?? ''] || null,
          break_start: row[header('pause_debut') ?? ''] || null,
          break_end: row[header('pause_fin') ?? ''] || null,
        },
      ]
    })
    try {
      await writeSchedules(items)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Import impossible.')
    }
  }

  async function addActivity() {
    if (!cell) return
    const current = rows.find((row) => row.agentId === cell.agentId && row.date === cell.date)
    const activities = [...(current?.activities ?? []), { code: activityCode.trim(), minutes: Number(minutes) || 0 }]
    try {
      await writeSchedules([
        {
          agent_id: cell.agentId,
          date: cell.date,
          shift_code: current?.shiftCode ?? 'OUV',
          start_time: current?.startTime ?? '09:00',
          end_time: current?.endTime ?? '17:00',
          break_start: current?.breakStart ?? null,
          break_end: current?.breakEnd ?? null,
          intraday_activities: activities as unknown as Json,
        },
      ])
      setCell(null)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Activité impossible.')
    }
  }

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
    absences: [],
    schedules: rows,
    holidays: [],
    offFlowCodes: new Set(offFlow),
    skillActivityIds: new Map(catalog.skills.map((skill) => [skill.id, skill.activityId])),
    dates,
    standardDayHours: 7.5,
  })

  return (
    <div className="mt-6 grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex items-center gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={() => setAnchor(shiftIsoDate(anchor, -7))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="text-sm font-medium">
            {formatIsoFr(start)} – {formatIsoFr(endOfWeek(anchor))}
          </span>
          <Button type="button" variant="secondary" size="sm" onClick={() => setAnchor(shiftIsoDate(anchor, 7))}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </span>
        <span className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" disabled={!canWrite} onClick={() => void applyPattern(true)}>
            Générer une rotation auto
          </Button>
          <label className="inline-flex cursor-pointer">
            <input
              type="file"
              accept=".csv,.xlsx,.xls"
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) void importFile(file)
                event.target.value = ''
              }}
            />
            <span className="inline-flex items-center rounded-xl border border-[#E2E0D8] bg-white px-4 py-2 text-sm font-semibold text-[#0F2D46]">
              Importer Planning Excel/CSV
            </span>
          </label>
          <Button type="button" disabled={!canWrite} onClick={() => void applyPattern(false)}>
            Appliquer semaine standard 9h-17h
          </Button>
        </span>
      </div>
      <Button type="button" variant="secondary" onClick={() => setModelsOpen((value) => !value)}>
        Modèles & Rotations
      </Button>
      {modelsOpen ? (
        <p className="text-xs text-muted">La rotation auto alterne la pause 12h-13h et 13h-14h sur la semaine affichée.</p>
      ) : null}
      {error ? <p className="rounded-2xl bg-[#f8e6e4] px-4 py-3 text-sm text-[#8d2b2b]">{error}</p> : null}
      <button type="button" className="text-left text-sm font-semibold text-[#0F2D46]" onClick={() => setOpenSummary((value) => !value)}>
        {openSummary ? '▼' : '▶'} Voir la synthèse ETP nets par équipe / skill
      </button>
      {openSummary ? (
        <div className="overflow-x-auto rounded-2xl border border-[#E2E0D8] bg-white">
          <table className="w-full text-left text-sm">
            <thead className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-4 py-3">Équipe</th>
                <th className="px-3 py-3">Skill</th>
                <th className="px-3 py-3">ETP net</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.byTeamSkill.map((row) => (
                <tr key={`${row.teamId}-${row.skillId}`} className="border-t border-line">
                  <td className="px-4 py-2">{catalog.teams.find((team) => team.id === row.teamId)?.name ?? 'Sans équipe'}</td>
                  <td className="px-3 py-2">{catalog.skills.find((skill) => skill.id === row.skillId)?.code ?? 'Sans skill'}</td>
                  <td className="px-3 py-2 font-mono">{formatFte(row.netFte)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <div className="overflow-x-auto rounded-2xl border border-[#E2E0D8] bg-white">
        <table className="w-full min-w-[980px] text-left text-sm">
          <thead>
            <tr className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              <th className="px-3 py-3">Agent</th>
              {DAYS.map((day) => (
                <th key={day} className="px-2 py-3">{day}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {catalog.agents.map((agent) => (
              <tr key={agent.id} className="border-t border-line align-top">
                <td className="px-3 py-2 font-medium">{agent.fullName}</td>
                {dates.map((date) => {
                  const schedule = rows.find((row) => row.agentId === agent.id && row.date === date)
                  const openCell = cell?.agentId === agent.id && cell.date === date
                  const closed = schedule?.shiftCode.toUpperCase() === 'FERM'
                  return (
                    <td key={date} className="px-2 py-2">
                      {schedule ? (
                        <div className={`rounded-xl px-2 py-2 text-xs ${closed ? 'bg-[#0F2D46] text-white' : 'bg-[#F4C430] text-[#0F2D46]'}`}>
                          <p className="font-semibold">{schedule.shiftCode}</p>
                          {schedule.startTime && schedule.endTime ? (
                            <p>
                              {schedule.startTime.slice(0, 5)}–{schedule.endTime.slice(0, 5)}
                            </p>
                          ) : null}
                          {schedule.breakStart && schedule.breakEnd ? (
                            <p>
                              Pause {schedule.breakStart.slice(0, 5)}–{schedule.breakEnd.slice(0, 5)}
                            </p>
                          ) : null}
                          <p className="mt-1 flex flex-wrap gap-1">
                            {schedule.activities.map((activity) => (
                              <span key={`${activity.code}-${activity.minutes}`} className="rounded-full bg-[#16273B] px-2 py-0.5 text-[10px] font-semibold text-white">
                                {activity.code} {formatSpan(activity.minutes)}
                              </span>
                            ))}
                          </p>
                        </div>
                      ) : (
                        <div className="h-8" />
                      )}
                      {canWrite ? (
                        <button type="button" className="mt-1 rounded-full border border-[#E2E0D8] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#0F2D46]" onClick={() => setCell({ agentId: agent.id, date })}>
                          + Activité
                        </button>
                      ) : null}
                      {openCell ? (
                        <div className="mt-1 grid gap-1">
                          <input className={controlClass} value={activityCode} onChange={(event) => setActivityCode(event.target.value)} />
                          <input className={controlClass} value={minutes} onChange={(event) => setMinutes(event.target.value)} />
                          <Button type="button" size="sm" onClick={() => void addActivity()}>
                            Ajouter
                          </Button>
                        </div>
                      ) : null}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
