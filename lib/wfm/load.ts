import type { SupabaseClient } from '@supabase/supabase-js'
import { currentAssignment } from '@/lib/people/assignment'
import { computeCapacity, type CapacityInput } from '@/lib/people/capacity'
import { shiftIsoDate, todayIso } from '@/lib/people/dates'
import type { HistoryPoint, HolidayMark } from '@/lib/wfm/engine'
import type { Database, Json } from '@/types/database'

type Client = SupabaseClient<Database>

export type HubSkill = {
  id: string
  code: string
  name: string
  channel: 'voice' | 'chat' | 'email' | 'backoffice' | null
}

export type HubHistory = {
  skills: HubSkill[]
  history: HistoryPoint[]
  aht: Record<string, number>
  holidays: HolidayMark[]
  standardDayHours: number
  summary: string
}

export type CapacitySeriesRow = {
  date: string
  skillId: string
  skillCode: string
  netFte: number
  shrinkagePct: number
}

export type PeoplePlan = {
  planned: { date: string; skillId: string; fte: number }[]
  series: CapacitySeriesRow[]
  recap: { team: string; skill: string; fte: number }[]
  holidays: HolidayMark[] | null
  summary: string
}

function missingSchema(message: string) {
  return /does not exist|schema cache/i.test(message)
}

function asChannel(value: string): HubSkill['channel'] {
  if (value === 'voice' || value === 'chat' || value === 'email' || value === 'backoffice') return value
  return null
}

export async function loadHubHistory(supabase: Client, organizationId: string): Promise<HubHistory> {
  const start = shiftIsoDate(todayIso(), -400)
  const [skills, activities, queues, agents, holidays, hours] = await Promise.all([
    supabase.from('skills').select('id, code, name, activity_id').eq('organization_id', organizationId).order('code'),
    supabase.from('activities').select('id, channel_type').eq('organization_id', organizationId),
    supabase
      .from('fact_queue_daily')
      .select('date, skill_id, offered_count, handled_count, custom_metrics')
      .eq('organization_id', organizationId)
      .gte('date', start),
    supabase
      .from('fact_agent_daily')
      .select('skill_id, handled_count, talk_time_sec, hold_time_sec, acw_time_sec')
      .eq('organization_id', organizationId)
      .gte('date', start),
    supabase.from('org_holidays').select('date, name, is_unworked').eq('organization_id', organizationId),
    supabase.from('organizations').select('standard_day_hours').eq('id', organizationId).single(),
  ])
  const failure = [skills.error, activities.error, queues.error].find(Boolean)
  if (failure) throw new Error(failure.message)

  const channels = new Map((activities.data ?? []).map((row) => [row.id, asChannel(row.channel_type)]))
  const catalog = new Map(
    (skills.data ?? []).map((row) => [
      row.id,
      { id: row.id, code: row.code, name: row.name, channel: channels.get(row.activity_id) ?? null },
    ]),
  )
  const history: HistoryPoint[] = (queues.data ?? []).map((row) => ({
    date: row.date,
    skillId: row.skill_id,
    offered: row.offered_count,
  }))
  const used = new Set(history.map((point) => point.skillId))
  const visible = [...catalog.values()].filter((skill) => used.has(skill.id))
  const handle = new Map<string, { seconds: number; count: number }>()
  for (const row of agents.data ?? []) {
    const current = handle.get(row.skill_id) ?? { seconds: 0, count: 0 }
    current.seconds += row.talk_time_sec + row.hold_time_sec + row.acw_time_sec
    current.count += row.handled_count
    handle.set(row.skill_id, current)
  }
  const aht: Record<string, number> = {}
  for (const [skillId, total] of handle) {
    if (total.count > 0) aht[skillId] = total.seconds / total.count
  }
  const fileHandle = new Map<string, { seconds: number; weight: number }>()
  for (const row of queues.data ?? []) {
    const metrics = row.custom_metrics
    const raw = metrics && typeof metrics === 'object' && !Array.isArray(metrics) ? (metrics as { dmt_sec?: unknown }).dmt_sec : null
    if (typeof raw !== 'number' || !(raw > 0) || aht[row.skill_id] != null) continue
    const bucket = fileHandle.get(row.skill_id) ?? { seconds: 0, weight: 0 }
    const weight = row.offered_count > 0 ? row.offered_count : 1
    bucket.seconds += raw * weight
    bucket.weight += weight
    fileHandle.set(row.skill_id, bucket)
  }
  for (const [skillId, bucket] of fileHandle) {
    if (bucket.weight > 0 && aht[skillId] == null) aht[skillId] = bucket.seconds / bucket.weight
  }
  const dates = history.map((point) => point.date).sort()
  const holidayRows = holidays.error ? [] : holidays.data ?? []
  const standardDayHours = !hours.error && hours.data ? Number(hours.data.standard_day_hours ?? 7.5) : 7.5
  const summary =
    history.length === 0
      ? 'Le Data Hub ne contient pas encore de faits de file sur les 400 derniers jours.'
      : `${history.length} lignes · ${visible.length} file${visible.length > 1 ? 's' : ''} · du ${dates[0]} au ${dates[dates.length - 1]}`

  return {
    skills: visible,
    history,
    aht,
    holidays: holidayRows.map((row) => ({ date: row.date, name: row.name, unworked: row.is_unworked })),
    standardDayHours,
    summary,
  }
}

export async function loadPeoplePlan(supabase: Client, organizationId: string, dates: string[]): Promise<PeoplePlan> {
  const window = dates.length > 0 ? dates.slice(-62) : Array.from({ length: 28 }, (_, index) => shiftIsoDate(todayIso(), -27 + index))
  const start = window[0]
  const end = window[window.length - 1]
  const [agentRows, teams, assignments, skillLinks, skills, absences, schedules, holidays, codes, hours] = await Promise.all([
    supabase.from('agents').select('id, weekly_contract_hours, productive_rate, status').eq('organization_id', organizationId),
    supabase.from('teams').select('id, name').eq('organization_id', organizationId),
    supabase.from('agent_assignments').select('id, agent_id, team_id, start_date, end_date').eq('organization_id', organizationId),
    supabase.from('agent_skills').select('agent_id, skill_id').eq('organization_id', organizationId),
    supabase.from('skills').select('id, code, activity_id').eq('organization_id', organizationId),
    supabase.from('agent_absences').select('agent_id, date, hours, status').eq('organization_id', organizationId).gte('date', start).lte('date', end),
    supabase
      .from('agent_schedules')
      .select('agent_id, date, shift_code, start_time, end_time, break_start, break_end, intraday_activities')
      .eq('organization_id', organizationId)
      .gte('date', start)
      .lte('date', end),
    supabase.from('org_holidays').select('date, name, is_unworked').eq('organization_id', organizationId),
    supabase.from('wfm_activity_codes').select('code, is_productive').eq('organization_id', organizationId),
    supabase.from('organizations').select('standard_day_hours').eq('id', organizationId).single(),
  ])
  if (agentRows.error) throw new Error(agentRows.error.message)
  const assignmentRows = (assignments.data ?? []).map((row) => ({
    id: row.id,
    agentId: row.agent_id,
    teamId: row.team_id,
    startDate: row.start_date,
    endDate: row.end_date,
  }))
  const links = skillLinks.data ?? []
  const teamNames = new Map((teams.data ?? []).map((row) => [row.id, row.name]))
  const skillCodes = new Map((skills.data ?? []).map((row) => [row.id, row.code]))
  const standardDayHours = !hours.error && hours.data ? Number(hours.data.standard_day_hours ?? 7.5) : 7.5
  const planned: PeoplePlan['planned'] = []
  const series: PeoplePlan['series'] = []
  const buckets = new Map<string, { team: string; skill: string; total: number; days: number }>()

  for (const date of window) {
    const agents = (agentRows.data ?? []).map((row) => ({
      id: row.id,
      weeklyContractHours: Number(row.weekly_contract_hours),
      productiveRate: Number(row.productive_rate ?? 100),
      active: row.status === 'active',
      skillIds: links.filter((link) => link.agent_id === row.id).map((link) => link.skill_id),
      teamId: currentAssignment(assignmentRows, row.id, date)?.teamId ?? null,
    }))
    const input: CapacityInput = {
      agents,
      absences: (absences.error ? [] : absences.data ?? [])
        .filter((row) => row.date === date)
        .map((row) => ({
          agentId: row.agent_id,
          date: row.date,
          hours: Number(row.hours),
          status: 'status' in row && typeof row.status === 'string' ? row.status : 'approved',
        })),
      schedules:
        schedules.error || !schedules.data
          ? []
          : schedules.data
              .filter((row) => row.date === date)
              .map((row) => ({
                agentId: row.agent_id,
                date: row.date,
                shiftCode: row.shift_code,
                startTime: row.start_time,
                endTime: row.end_time,
                breakStart: row.break_start,
                breakEnd: row.break_end,
                activities: Array.isArray(row.intraday_activities)
                  ? row.intraday_activities.flatMap((item) => {
                      if (!item || typeof item !== 'object') return []
                      const record = item as { code?: unknown; minutes?: unknown }
                      const minutes = Number(record.minutes)
                      return typeof record.code === 'string' && Number.isFinite(minutes) ? [{ code: record.code, minutes }] : []
                    })
                  : [],
              })),
      holidays: (holidays.error ? [] : holidays.data ?? []).map((row) => ({ date: row.date, unworked: row.is_unworked })),
      offFlowCodes: new Set((codes.error ? [] : codes.data ?? []).filter((row) => !row.is_productive).map((row) => row.code)),
      skillActivityIds: new Map((skills.data ?? []).map((row) => [row.id, row.activity_id])),
      dates: [date],
      standardDayHours,
    }
    const snapshot = computeCapacity(input)
    const shrinkagePct = snapshot.shrinkageRate == null ? 0 : Math.round(snapshot.shrinkageRate * 1000) / 10
    const bySkill = new Map<string, number>()
    for (const row of snapshot.byTeamSkill) {
      if (!row.skillId) continue
      bySkill.set(row.skillId, (bySkill.get(row.skillId) ?? 0) + row.netFte)
      const key = `${row.teamId ?? ''}|${row.skillId}`
      const bucket = buckets.get(key) ?? {
        team: row.teamId ? teamNames.get(row.teamId) ?? 'Équipe' : 'Sans équipe',
        skill: skillCodes.get(row.skillId) ?? 'Skill',
        total: 0,
        days: 0,
      }
      bucket.total += row.netFte
      bucket.days += 1
      buckets.set(key, bucket)
    }
    for (const [skillId, fte] of bySkill) {
      planned.push({ date, skillId, fte })
      series.push({ date, skillId, skillCode: skillCodes.get(skillId) ?? skillId, netFte: fte, shrinkagePct })
    }
  }

  const blocked = [absences.error, schedules.error, holidays.error, codes.error].find((error) => error && !missingSchema(error.message))
  if (blocked) throw new Error(blocked.message)
  const recap = [...buckets.values()]
    .map((row) => ({ team: row.team, skill: row.skill, fte: row.days ? row.total / row.days : 0 }))
    .sort((left, right) => left.team.localeCompare(right.team, 'fr') || left.skill.localeCompare(right.skill, 'fr'))
  return {
    planned,
    series,
    recap,
    holidays: holidays.error ? null : (holidays.data ?? []).map((row) => ({ date: row.date, name: row.name, unworked: row.is_unworked })),
    summary: `${window.length} jours synchronisés · ${recap.length} couple${recap.length > 1 ? 's' : ''} équipe / skill`,
  }
}

export async function loadScenario(supabase: Client, organizationId: string) {
  const { data, error } = await supabase
    .from('wfm_scenarios')
    .select('horizon_months, forecast_model, queue_params, event_adjustments, manual_fte_overrides')
    .eq('organization_id', organizationId)
    .eq('name', 'Plan par défaut')
    .maybeSingle()
  if (error && missingSchema(error.message)) return { ready: false as const, row: null }
  if (error) throw new Error(error.message)
  return { ready: true as const, row: data }
}

export async function saveScenario(
  supabase: Client,
  organizationId: string,
  payload: {
    horizon_months: number
    forecast_model: string
    queue_params: Json
    event_adjustments: Json
    manual_fte_overrides: Json
  },
) {
  const { error } = await supabase.from('wfm_scenarios').upsert(
    { organization_id: organizationId, name: 'Plan par défaut', ...payload },
    { onConflict: 'organization_id,name' },
  )
  if (error && missingSchema(error.message)) return false
  if (error) throw new Error(error.message)
  return true
}
