import { currentAssignment, type AssignmentSpan } from '@/lib/people/assignment'
import { computeCapacity, type CapacityInput } from '@/lib/people/capacity'
import { eachIsoDate, shiftIsoDate } from '@/lib/people/dates'
import type { KpiDirection, KpiFormula, KpiSkillChannel, KpiTerm } from '@/types/database'

export type KpiStatus = 'on_target' | 'warning' | 'off_target'

const STATE_FIELDS = new Set(['logged_time_sec', 'available_time_sec', 'aux_time_sec'])

export type PerfMeasure = {
  date: string
  agentId: string | null
  skillId: string
  values: Record<string, number>
  custom: Record<string, number>
}

export type PerfSkillRef = {
  id: string
  activityId: string
  channel: KpiSkillChannel | null
}

export type PerfAssignment = AssignmentSpan & { agentId: string }

export type PerfSource = {
  agentFacts: PerfMeasure[]
  queueFacts: PerfMeasure[]
  absences: { agentId: string; date: string; hours: number; status: string }[]
  agents: { id: string; weeklyContractHours: number }[]
  skills: PerfSkillRef[]
  assignments: PerfAssignment[]
  agentSkillIds: { agentId: string; skillId: string }[]
}

export type PerfFilter = {
  start: string
  end: string
  teamId?: string | null
  skillId?: string | null
  activityId?: string | null
  agentId?: string | null
}

export type PerfDataset = {
  agentFacts: PerfMeasure[]
  queueFacts: PerfMeasure[]
  absences: { agentId: string; date: string; hours: number }[]
  contracts: { agentId: string; date: string; weeklyContractHours: number }[]
}

export function previousPeriod(start: string, end: string) {
  const length = eachIsoDate(start, end, false).filter((date) => date <= end).length
  const previousEnd = shiftIsoDate(start, -1)
  return { start: shiftIsoDate(previousEnd, -(Math.max(length, 1) - 1)), end: previousEnd }
}

export function kpiStatus(
  value: number | null,
  target: number | null,
  direction: KpiDirection,
): KpiStatus | null {
  if (value == null || target == null || !Number.isFinite(value) || !Number.isFinite(target)) return null
  if (direction === 'higher_is_better') {
    if (value >= target) return 'on_target'
    if (value >= target * 0.95) return 'warning'
    return 'off_target'
  }
  if (value <= target) return 'on_target'
  if (value <= target * 1.05) return 'warning'
  return 'off_target'
}

export function deltaRatio(current: number | null, previous: number | null) {
  if (current == null || previous == null || previous === 0) return null
  return (current - previous) / Math.abs(previous)
}

function asFormula(value: unknown): KpiFormula | null {
  if (!value || typeof value !== 'object') return null
  const record = value as KpiFormula
  if (record.version !== 1) return null
  if (record.aggregation !== 'ratio' && record.aggregation !== 'sum' && record.aggregation !== 'stock') return null
  return record
}

export function parseFormula(value: unknown) {
  return asFormula(value)
}

function skillAllowed(skill: PerfSkillRef | undefined, formula: KpiFormula, filter: PerfFilter) {
  if (!skill) return false
  if (filter.skillId && skill.id !== filter.skillId) return false
  if (filter.activityId && skill.activityId !== filter.activityId) return false
  if (formula.skill_channel_filter && (!skill.channel || !formula.skill_channel_filter.includes(skill.channel))) {
    return false
  }
  return true
}

function dedupeStateTimes(rows: PerfMeasure[]) {
  const sorted = [...rows].sort(
    (left, right) =>
      left.date.localeCompare(right.date) ||
      (left.agentId ?? '').localeCompare(right.agentId ?? '') ||
      left.skillId.localeCompare(right.skillId),
  )
  const seen = new Set<string>()
  return sorted.map((row) => {
    if (!row.agentId) return row
    const key = `${row.agentId}|${row.date}`
    if (!seen.has(key)) {
      seen.add(key)
      return row
    }
    const values = { ...row.values }
    for (const field of STATE_FIELDS) values[field] = 0
    return { ...row, values }
  })
}

export function assembleDataset(source: PerfSource, filter: PerfFilter, formula: KpiFormula): PerfDataset {
  const skills = new Map(source.skills.map((skill) => [skill.id, skill]))
  const dates = eachIsoDate(filter.start, filter.end, false).filter((date) => date <= filter.end)
  const dateSet = new Set(dates)

  const agentOnTeam = (agentId: string, date: string) => {
    if (!filter.teamId) return true
    return currentAssignment(source.assignments, agentId, date)?.teamId === filter.teamId
  }

  const agentFacts = dedupeStateTimes(
    source.agentFacts.filter((row) => {
      if (!dateSet.has(row.date) || !row.agentId) return false
      if (filter.agentId && row.agentId !== filter.agentId) return false
      if (!agentOnTeam(row.agentId, row.date)) return false
      return skillAllowed(skills.get(row.skillId), formula, filter)
    }),
  )

  const teamSkillKeys = new Set<string>()
  for (const row of agentFacts) teamSkillKeys.add(`${row.date}|${row.skillId}`)
  if (filter.teamId) {
    for (const link of source.agentSkillIds) {
      for (const date of dates) {
        if (!agentOnTeam(link.agentId, date)) continue
        if (filter.agentId && link.agentId !== filter.agentId) continue
        if (skillAllowed(skills.get(link.skillId), formula, filter)) teamSkillKeys.add(`${date}|${link.skillId}`)
      }
    }
  }

  const queueFacts = source.queueFacts.filter((row) => {
    if (!dateSet.has(row.date)) return false
    if (!skillAllowed(skills.get(row.skillId), formula, filter)) return false
    if (!filter.teamId && !filter.agentId) return true
    return teamSkillKeys.has(`${row.date}|${row.skillId}`)
  })

  const absences = source.absences.filter((row) => {
    if (row.status !== 'approved' || !dateSet.has(row.date)) return false
    if (filter.agentId && row.agentId !== filter.agentId) return false
    return agentOnTeam(row.agentId, row.date)
  })

  const contracts = source.agents.flatMap((agent) => {
    if (filter.agentId && agent.id !== filter.agentId) return []
    return dates.flatMap((date) =>
      agentOnTeam(agent.id, date) ? [{ agentId: agent.id, date, weeklyContractHours: agent.weeklyContractHours }] : [],
    )
  })

  return { agentFacts, queueFacts, absences, contracts }
}

function readNumber(row: PerfMeasure, field: string) {
  if (field.startsWith('custom_metrics.')) return Number(row.custom[field.slice('custom_metrics.'.length)] ?? 0)
  return Number(row.values[field] ?? 0)
}

function rowsFor(dataset: PerfDataset, source: 'fact_agent_daily' | 'fact_queue_daily') {
  return source === 'fact_agent_daily' ? dataset.agentFacts : dataset.queueFacts
}

function evalTerm(term: KpiTerm, dataset: PerfDataset): number {
  if (term.op === 'add') return term.terms.reduce((sum, item) => sum + evalTerm(item, dataset), 0)
  if (term.op === 'mul') return term.factor * evalTerm(term.term, dataset)
  if (term.source === 'agent_absences') {
    const total = dataset.absences.reduce((sum, row) => sum + row.hours, 0)
    return term.op === 'sum' ? total / (term.divisor ?? 1) : average(dataset.absences.map((row) => row.hours))
  }
  if (term.source === 'agent_contract_days') {
    const values = dataset.contracts.map((row) => row.weeklyContractHours)
    const total = values.reduce((sum, value) => sum + value, 0)
    return term.op === 'sum' ? total / (term.divisor ?? 1) : average(values)
  }
  const rows = rowsFor(dataset, term.source)
  if (term.op === 'last_by_date') {
    const last = rows.reduce((max, row) => (row.date > max ? row.date : max), '')
    return rows.filter((row) => row.date === last).reduce((sum, row) => sum + readNumber(row, term.field), 0)
  }
  if (term.op === 'avg') return average(rows.map((row) => readNumber(row, term.field)))
  const total = rows.reduce((sum, row) => sum + readNumber(row, term.field), 0)
  return total / (term.divisor ?? 1)
}

function average(values: number[]) {
  if (values.length === 0) return 0
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

export function evaluateFormula(formula: KpiFormula, dataset: PerfDataset) {
  if (formula.aggregation === 'ratio') {
    const denominator = evalTerm(formula.denominator, dataset)
    if (denominator === 0) return formula.null_if_denominator_zero === false ? 0 : null
    return (evalTerm(formula.numerator, dataset) / denominator) * (formula.scale ?? 1)
  }
  return evalTerm(formula.value, dataset)
}

export function measureKpi(source: PerfSource, filter: PerfFilter, formula: unknown) {
  const parsed = asFormula(formula)
  if (!parsed) return null
  return evaluateFormula(parsed, assembleDataset(source, filter, parsed))
}

export type Grain = 'day' | 'week' | 'month'

export function bucketKeys(start: string, end: string, grain: Grain) {
  const dates = eachIsoDate(start, end, false).filter((date) => date <= end)
  const groups = new Map<string, string[]>()
  for (const date of dates) {
    const key = grain === 'month' ? date.slice(0, 7) : grain === 'week' ? weekKey(date) : date
    const list = groups.get(key) ?? []
    list.push(date)
    groups.set(key, list)
  }
  return [...groups.entries()].map(([key, days]) => ({
    key,
    start: days[0],
    end: days[days.length - 1],
  }))
}

function weekKey(iso: string) {
  const [year, month, day] = iso.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  const weekday = date.getUTCDay()
  const delta = weekday === 0 ? -6 : 1 - weekday
  return shiftIsoDate(iso, delta)
}

export function fteForPeriod(capacity: Omit<CapacityInput, 'dates'>, start: string, end: string) {
  const dates = eachIsoDate(start, end, false).filter((date) => date <= end)
  return computeCapacity({ ...capacity, dates }).netFte
}

export const STATUS_LABEL: Record<KpiStatus, string> = {
  on_target: 'Objectif tenu',
  warning: 'Vigilance',
  off_target: 'Hors objectif',
}
