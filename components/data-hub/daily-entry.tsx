'use client'

import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { HubAccess } from '@/components/data-hub/access'
import { measureFields, todayIso } from '@/lib/data-hub/fields'
import { submitIngest, type IngestReport } from '@/lib/data-hub/ingest'
import type { ImportGrain, Json } from '@/types/database'

type AgentRow = {
  id: string
  employee_code: string
  full_name: string
  needs_completion: boolean
}

type SkillRow = {
  id: string
  code: string
  name: string
}

type Grid = Record<string, Record<string, string>>

const AGENT_FACTS =
  'agent_id, handled_count, talk_time_sec, hold_time_sec, acw_time_sec, logged_time_sec, available_time_sec, aux_time_sec, transfers_count, fcr_count, csat_score_sum, csat_responses_count, qa_score_sum, qa_eval_count'

function blankRow(keys: string[]) {
  return Object.fromEntries(keys.map((key) => [key, '']))
}

function sameGrid(left: Grid, right: Grid) {
  return JSON.stringify(left) === JSON.stringify(right)
}

function parseCell(raw: string, kind: 'int' | 'decimal') {
  const trimmed = raw.trim().replace(/\s/g, '').replace(',', '.')
  if (trimmed === '') return { ok: true as const, value: 0 }
  const pattern = kind === 'int' ? /^\d+$/ : /^\d+(\.\d+)?$/
  if (!pattern.test(trimmed)) return { ok: false as const }
  return { ok: true as const, value: Number(trimmed) }
}

export function DailyEntry({ access }: { access: HubAccess }) {
  const [grain, setGrain] = useState<ImportGrain>('agent_daily')
  const [date, setDate] = useState(todayIso)
  const [skills, setSkills] = useState<SkillRow[]>([])
  const [skillId, setSkillId] = useState('')
  const [agents, setAgents] = useState<AgentRow[]>([])
  const [values, setValues] = useState<Grid>({})
  const [initial, setInitial] = useState<Grid>({})
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [report, setReport] = useState<IngestReport | null>(null)

  const measures = measureFields(grain)
  const measureKeys = measures.map((field) => field.key)
  const selectedSkill = skills.find((skill) => skill.id === skillId) ?? null

  useEffect(() => {
    if (!access.supabase || !access.organizationId) {
      setSkills([])
      setAgents([])
      setValues({})
      setInitial({})
      return
    }

    const supabase = access.supabase
    const organizationId = access.organizationId
    let cancelled = false
    setLoading(true)
    setError(null)
    setReport(null)

    async function load() {
      const skillQuery = await supabase
        .from('skills')
        .select('id, code, name')
        .eq('organization_id', organizationId)
        .eq('is_active', true)
        .order('code')

      if (cancelled) return
      if (skillQuery.error) {
        setError(skillQuery.error.message)
        setLoading(false)
        return
      }

      const nextSkills = skillQuery.data ?? []
      setSkills(nextSkills)
      const activeSkill = nextSkills.some((skill) => skill.id === skillId)
        ? skillId
        : (nextSkills[0]?.id ?? '')
      if (activeSkill !== skillId) setSkillId(activeSkill)

      if (grain === 'queue_daily') {
        const facts = await supabase
          .from('fact_queue_daily')
          .select(
            'skill_id, offered_count, handled_count, abandoned_count, sla_answered_count, sla_threshold_sec, wait_time_total_sec, backlog_count, reopened_count',
          )
          .eq('organization_id', organizationId)
          .eq('date', date)

        if (cancelled) return
        if (facts.error) {
          setError(facts.error.message)
          setLoading(false)
          return
        }

        const grid: Grid = {}
        for (const skill of nextSkills) {
          const fact = facts.data?.find((row) => row.skill_id === skill.id)
          const cells = blankRow(measureKeys)
          if (fact) {
            for (const key of measureKeys) {
              const value = fact[key as keyof typeof fact]
              if (typeof value === 'number' && value !== 0) cells[key] = String(value)
            }
          }
          grid[skill.id] = cells
        }
        setAgents([])
        setValues(grid)
        setInitial(grid)
        setLoading(false)
        return
      }

      if (!activeSkill) {
        setAgents([])
        setValues({})
        setInitial({})
        setLoading(false)
        return
      }

      const [agentQuery, factQuery] = await Promise.all([
        supabase
          .from('agents')
          .select('id, employee_code, full_name, needs_completion')
          .eq('organization_id', organizationId)
          .eq('status', 'active')
          .order('full_name'),
        supabase
          .from('fact_agent_daily')
          .select(AGENT_FACTS)
          .eq('organization_id', organizationId)
          .eq('date', date)
          .eq('skill_id', activeSkill),
      ])

      if (cancelled) return
      if (agentQuery.error || factQuery.error) {
        setError(agentQuery.error?.message ?? factQuery.error?.message ?? 'Lecture impossible.')
        setLoading(false)
        return
      }

      const grid: Grid = {}
      for (const agent of agentQuery.data ?? []) {
        const fact = factQuery.data?.find((row) => row.agent_id === agent.id)
        const cells = blankRow(measureKeys)
        if (fact) {
          for (const key of measureKeys) {
            const value = fact[key as keyof typeof fact]
            if (typeof value === 'number' && value !== 0) cells[key] = String(value)
          }
        }
        grid[agent.id] = cells
      }
      setAgents(agentQuery.data ?? [])
      setValues(grid)
      setInitial(grid)
      setLoading(false)
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [access.supabase, access.organizationId, grain, date, skillId, measureKeys.join('|')])

  const dirty = useMemo(() => !sameGrid(values, initial), [values, initial])

  function updateCell(rowId: string, key: string, value: string) {
    setReport(null)
    setValues((current) => ({
      ...current,
      [rowId]: { ...current[rowId], [key]: value },
    }))
  }

  async function save() {
    if (!access.supabase || !access.organizationId || !access.canWrite) return
    const rows: Record<string, string | number>[] = []
    const sourceRows = grain === 'agent_daily' ? agents.map((agent) => agent.id) : skills.map((skill) => skill.id)

    for (const rowId of sourceRows) {
      if (sameGrid({ [rowId]: values[rowId] ?? {} }, { [rowId]: initial[rowId] ?? {} })) continue
      const payload: Record<string, string | number> = { date }
      if (grain === 'agent_daily') {
        const agent = agents.find((item) => item.id === rowId)
        const skill = selectedSkill
        if (!agent || !skill) continue
        payload.employee_code = agent.employee_code
        payload.full_name = agent.full_name
        payload.skill_code = skill.code
      } else {
        const skill = skills.find((item) => item.id === rowId)
        if (!skill) continue
        payload.skill_code = skill.code
      }

      for (const field of measures) {
        const parsed = parseCell(values[rowId]?.[field.key] ?? '', field.kind === 'decimal' ? 'decimal' : 'int')
        if (!parsed.ok) {
          setError(`Valeur invalide : ${field.label}`)
          return
        }
        payload[field.key] = parsed.value
      }
      rows.push(payload)
    }

    if (rows.length === 0) {
      setError('Aucune modification à enregistrer.')
      return
    }

    setBusy(true)
    setError(null)
    try {
      const nextReport = await submitIngest(access.supabase, {
        organizationId: access.organizationId,
        grain,
        rows: rows as Json,
        deduplicateStateTimes: true,
        sourceType: 'manual',
        fileName: null,
      })
      setReport(nextReport)
      setInitial(values)
      access.onImported()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Enregistrement refusé.')
    } finally {
      setBusy(false)
    }
  }

  const rowIds = grain === 'agent_daily' ? agents.map((agent) => agent.id) : skills.map((skill) => skill.id)

  return (
    <section className="rounded-3xl border border-line bg-card p-5 shadow-card">
      <div className="flex flex-wrap items-end gap-3">
        <div className="inline-grid grid-flow-col rounded-full border border-[#E2E0D8] bg-white p-1">
          <button
            type="button"
            onClick={() => setGrain('agent_daily')}
            className={`rounded-full px-3 py-1.5 text-sm ${grain === 'agent_daily' ? 'bg-[#F4C430] font-semibold text-[#0F2D46]' : 'text-[#0F2D46]'}`}
          >
            Agent / Skill
          </button>
          <button
            type="button"
            onClick={() => setGrain('queue_daily')}
            className={`rounded-full px-3 py-1.5 text-sm ${grain === 'queue_daily' ? 'bg-[#F4C430] font-semibold text-[#0F2D46]' : 'text-[#0F2D46]'}`}
          >
            Flux / Skill
          </button>
        </div>
        <label className="grid gap-1 text-xs text-muted">
          Date
          <Input type="date" value={date} onChange={(event) => setDate(event.target.value)} className="w-44" />
        </label>
        {grain === 'agent_daily' ? (
          <label className="grid gap-1 text-xs text-muted">
            Compétence
            <select
              value={skillId}
              onChange={(event) => setSkillId(event.target.value)}
              className="h-10 rounded-xl border border-line bg-card px-3 text-sm text-ink"
            >
              {skills.length === 0 ? <option value="">Aucune compétence</option> : null}
              {skills.map((skill) => (
                <option key={skill.id} value={skill.id}>
                  {skill.code}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <Button type="button" disabled={!access.canWrite || busy || !dirty} onClick={() => void save()}>
          Enregistrer
        </Button>
      </div>

      <p className="mt-3 text-sm text-muted">
        {grain === 'agent_daily'
          ? 'Une compétence à la fois : les temps d’état sont enregistrés tels quels pour cette skill.'
          : 'Le backlog repris est celui saisi pour la date. Les volumes remplacent la ligne existante.'}
      </p>

      {error ? <p className="mt-3 text-sm text-[#8d2b2b]">{error}</p> : null}
      {report ? (
        <p className="mt-3 text-sm text-[#0c5c48]" aria-live="polite">
          rows_processed : {report.rows_processed} · agents_auto_created : {report.agents_auto_created}
        </p>
      ) : null}

      {!access.supabase || !access.organizationId ? (
        <p className="mt-6 text-sm text-muted">
          La grille se remplit depuis les faits du jour. Connectez Supabase pour charger et enregistrer.
        </p>
      ) : loading ? (
        <p className="mt-6 text-sm text-muted">Chargement de la journée…</p>
      ) : rowIds.length === 0 ? (
        <p className="mt-6 text-sm text-muted">
          {grain === 'agent_daily'
            ? 'Aucun agent actif ou aucune compétence pour cette organisation.'
            : 'Aucune compétence active. Créez-les depuis l’import fichier.'}
        </p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[920px] border-separate border-spacing-0 text-sm">
            <thead>
              <tr>
                <th className="sticky left-0 z-10 bg-card px-2 py-2 text-left text-xs font-medium text-muted">
                  {grain === 'agent_daily' ? 'Agent' : 'Compétence'}
                </th>
                {measures.map((field) => (
                  <th key={field.key} className="px-2 py-2 text-right text-xs font-medium text-muted">
                    {field.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rowIds.map((rowId) => {
                const agent = agents.find((item) => item.id === rowId)
                const skill = skills.find((item) => item.id === rowId)
                return (
                  <tr key={rowId} className="border-t border-line">
                    <th className="sticky left-0 z-10 bg-card px-2 py-1 text-left font-medium">
                      {grain === 'agent_daily' ? (
                        <span className="block">
                          {agent?.full_name}
                          <span className="ml-2 font-mono text-xs font-normal text-muted">
                            {agent?.employee_code}
                          </span>
                          {agent?.needs_completion ? (
                            <span className="ml-2 text-xs font-normal text-[#8a4b12]">à compléter</span>
                          ) : null}
                        </span>
                      ) : (
                        <span>
                          {skill?.code}
                          <span className="ml-2 text-xs font-normal text-muted">{skill?.name}</span>
                        </span>
                      )}
                    </th>
                    {measures.map((field) => (
                      <td key={field.key} className="px-1 py-1">
                        <input
                          inputMode={field.kind === 'decimal' ? 'decimal' : 'numeric'}
                          value={values[rowId]?.[field.key] ?? ''}
                          onChange={(event) => updateCell(rowId, field.key, event.target.value)}
                          className="h-8 w-full min-w-24 rounded-lg border border-transparent bg-transparent px-2 text-right font-mono hover:border-line focus:border-accent focus:outline-none"
                          aria-label={`${grain === 'agent_daily' ? agent?.full_name : skill?.code} ${field.label}`}
                        />
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
