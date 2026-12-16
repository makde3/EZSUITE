'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  deleteAbsences,
  loadAbsences,
  removeAgentSkill,
  upsertAbsences,
  upsertAgentSkills,
  type PeopleAbsence,
  type PeopleAgent,
  type PeopleAgentSkill,
  type PeopleClient,
  type PeopleSkill,
} from '@/lib/people/data'
import { eachIsoDate, formatIsoFr, isWeekend, shiftIsoDate, todayIso } from '@/lib/people/dates'
import { parseHours } from '@/lib/people/hr-file'
import { ABSENCE_TYPES, controlClass } from '@/lib/people/labels'

function continuesAbsence(previous: string, next: string) {
  let cursor = shiftIsoDate(previous, 1)
  while (cursor < next) {
    if (!isWeekend(cursor)) return false
    cursor = shiftIsoDate(cursor, 1)
  }
  return cursor === next
}

function groupAbsences(rows: PeopleAbsence[]) {
  const sorted = [...rows].sort(
    (left, right) =>
      left.date.localeCompare(right.date) ||
      left.absenceType.localeCompare(right.absenceType) ||
      left.hours - right.hours,
  )
  const groups: { type: string; hours: number; start: string; end: string; ids: string[] }[] = []
  for (const row of sorted) {
    const last = groups[groups.length - 1]
    if (last && last.type === row.absenceType && last.hours === row.hours && continuesAbsence(last.end, row.date)) {
      last.end = row.date
      last.ids.push(row.id)
    } else {
      groups.push({
        type: row.absenceType,
        hours: row.hours,
        start: row.date,
        end: row.date,
        ids: [row.id],
      })
    }
  }
  return groups.sort((left, right) => right.start.localeCompare(left.start))
}

export function SkillsTab({
  supabase,
  organizationId,
  agent,
  skills,
  agentSkills,
  canWrite,
  onChanged,
}: {
  supabase: PeopleClient
  organizationId: string
  agent: PeopleAgent
  skills: PeopleSkill[]
  agentSkills: PeopleAgentSkill[]
  canWrite: boolean
  onChanged: () => Promise<void>
}) {
  const held = agentSkills.filter((row) => row.agentId === agent.id)
  const [skillId, setSkillId] = useState(skills.find((skill) => skill.isActive)?.id ?? '')
  const [acquiredDate, setAcquiredDate] = useState(todayIso())
  const [level, setLevel] = useState('1')
  const [absenceType, setAbsenceType] = useState<(typeof ABSENCE_TYPES)[number]>('CP')
  const [start, setStart] = useState(todayIso())
  const [end, setEnd] = useState(todayIso())
  const [hours, setHours] = useState('7')
  const [skipWeekends, setSkipWeekends] = useState(true)
  const [absences, setAbsences] = useState<PeopleAbsence[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const today = todayIso()

  useEffect(() => {
    let cancelled = false
    loadAbsences(supabase, organizationId, agent.id)
      .then((rows) => {
        if (!cancelled) setAbsences(rows)
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'Absences illisibles.')
      })
    return () => {
      cancelled = true
    }
  }, [supabase, organizationId, agent.id])

  async function refreshAbsences() {
    setAbsences(await loadAbsences(supabase, organizationId, agent.id))
  }

  async function addSkill() {
    if (!skillId || !acquiredDate) return
    setBusy(true)
    setError(null)
    try {
      await upsertAgentSkills(supabase, {
        organizationId,
        agentIds: [agent.id],
        skillId,
        acquiredDate,
        proficiencyLevel: Number(level),
      })
      await onChanged()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Compétence impossible.')
    } finally {
      setBusy(false)
    }
  }

  async function changeLevel(row: PeopleAgentSkill, proficiencyLevel: number) {
    setBusy(true)
    setError(null)
    try {
      await upsertAgentSkills(supabase, {
        organizationId,
        agentIds: [agent.id],
        skillId: row.skillId,
        acquiredDate: row.acquiredDate,
        proficiencyLevel,
      })
      await onChanged()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Mise à jour impossible.')
    } finally {
      setBusy(false)
    }
  }

  async function removeSkill(id: string) {
    setBusy(true)
    setError(null)
    try {
      await removeAgentSkill(supabase, organizationId, id)
      await onChanged()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Retrait impossible.')
    } finally {
      setBusy(false)
    }
  }

  async function addAbsence() {
    if (!start || !end || end < start) {
      setError('La fin d’absence doit être le même jour ou après le début.')
      return
    }
    const parsedHours = parseHours(hours, Number.NaN)
    if (parsedHours == null || parsedHours > 24 || Number.isNaN(parsedHours)) {
      setError('Les heures par jour doivent être supérieures à 0 et d’au plus 24.')
      return
    }
    const dates = eachIsoDate(start, end, skipWeekends)
    if (dates.length === 0) {
      setError('Aucun jour à enregistrer sur cette période.')
      return
    }
    if (dates.length > 366) {
      setError('La période dépasse un an.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await upsertAbsences(supabase, {
        organizationId,
        agentId: agent.id,
        dates,
        absenceType,
        hours: parsedHours,
      })
      await refreshAbsences()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Absence impossible.')
    } finally {
      setBusy(false)
    }
  }

  async function removeGroup(ids: string[]) {
    setBusy(true)
    setError(null)
    try {
      await deleteAbsences(supabase, organizationId, ids)
      await refreshAbsences()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Suppression impossible.')
    } finally {
      setBusy(false)
    }
  }

  const groups = groupAbsences(absences)
  const upcoming = groups.filter((group) => group.end >= today)
  const past = groups.filter((group) => group.end < today)
  const skillById = new Map(skills.map((skill) => [skill.id, skill]))

  function absenceList(title: string, items: typeof groups) {
    return (
      <div className="mt-4">
        <p className="text-sm font-medium">{title}</p>
        {items.length === 0 ? <p className="mt-1 text-sm text-muted">Aucune.</p> : null}
        <ul className="mt-2 grid gap-2">
          {items.map((group) => (
            <li key={group.ids[0]} className="flex items-center justify-between gap-3 rounded-2xl bg-[#fbf8f2] px-3 py-2 text-sm">
              <span>
                {group.type} · {formatIsoFr(group.start)}
                {group.end === group.start ? '' : ` → ${formatIsoFr(group.end)}`} · {group.hours} h/j
              </span>
              {canWrite ? (
                <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void removeGroup(group.ids)}>
                  Retirer
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    )
  }

  return (
    <div className="grid gap-5">
      {error ? <p className="rounded-2xl bg-[#f8e6e4] px-4 py-3 text-sm text-[#8d2b2b]">{error}</p> : null}

      <div>
        <p className="text-sm font-medium">Compétences</p>
        <ul className="mt-2 grid gap-2">
          {held.length === 0 ? <li className="text-sm text-muted">Aucune compétence.</li> : null}
          {held.map((row) => {
            const skill = skillById.get(row.skillId)
            return (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-card px-3 py-2">
                <span className="text-sm">
                  <span className="font-medium">{skill?.code ?? 'Compétence'}</span>
                  <span className="text-muted"> · {formatIsoFr(row.acquiredDate)}</span>
                </span>
                <span className="flex items-center gap-2">
                  <select
                    className={`${controlClass} h-8 w-24`}
                    value={row.proficiencyLevel}
                    disabled={!canWrite || busy}
                    onChange={(event) => void changeLevel(row, Number(event.target.value))}
                  >
                    <option value={1}>Niv. 1</option>
                    <option value={2}>Niv. 2</option>
                    <option value={3}>Niv. 3</option>
                  </select>
                  {canWrite ? (
                    <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void removeSkill(row.id)}>
                      Retirer
                    </Button>
                  ) : null}
                </span>
              </li>
            )
          })}
        </ul>
        <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto_auto]">
          <select className={controlClass} value={skillId} disabled={!canWrite} onChange={(event) => setSkillId(event.target.value)}>
            <option value="">Compétence</option>
            {skills
              .filter((skill) => skill.isActive)
              .map((skill) => (
                <option key={skill.id} value={skill.id}>
                  {skill.code}
                </option>
              ))}
          </select>
          <input type="date" className={controlClass} value={acquiredDate} disabled={!canWrite} onChange={(event) => setAcquiredDate(event.target.value)} />
          <select className={controlClass} value={level} disabled={!canWrite} onChange={(event) => setLevel(event.target.value)}>
            <option value="1">Niveau 1</option>
            <option value="2">Niveau 2</option>
            <option value="3">Niveau 3</option>
          </select>
        </div>
        <Button type="button" className="mt-3" disabled={!canWrite || busy || !skillId} onClick={() => void addSkill()}>
          Ajouter la compétence
        </Button>
      </div>

      <div className="rounded-2xl border border-line bg-card p-4">
        <p className="text-sm font-medium">Absence</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">
            Début
            <input type="date" className={controlClass} value={start} disabled={!canWrite} onChange={(event) => setStart(event.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">
            Fin
            <input type="date" className={controlClass} value={end} disabled={!canWrite} onChange={(event) => setEnd(event.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">
            Type
            <select
              className={controlClass}
              value={absenceType}
              disabled={!canWrite}
              onChange={(event) => setAbsenceType(event.target.value as (typeof ABSENCE_TYPES)[number])}
            >
              {ABSENCE_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            Heures par jour
            <Input value={hours} disabled={!canWrite} onChange={(event) => setHours(event.target.value)} inputMode="decimal" />
          </label>
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm">
          <Checkbox checked={skipWeekends} disabled={!canWrite} onCheckedChange={(checked) => setSkipWeekends(checked === true)} />
          Exclure les week-ends
        </label>
        <Button type="button" className="mt-3" disabled={!canWrite || busy} onClick={() => void addAbsence()}>
          Enregistrer l’absence
        </Button>
        {absenceList('À venir', upcoming)}
        {absenceList('Passées', past)}
      </div>
    </div>
  )
}
