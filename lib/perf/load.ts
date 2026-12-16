import type { SupabaseClient } from '@supabase/supabase-js'
import type { CapacityActivity, CapacityInput, CapacitySchedule } from '@/lib/people/capacity'
import { currentAssignment } from '@/lib/people/assignment'
import type { PerfMeasure, PerfSource } from '@/lib/perf/engine'
import type { PerfCatalog, PerfDefinition, PerfSetting } from '@/components/perf/types'
import type { Database, Json, KpiChannel, KpiDirection, KpiSkillChannel, KpiUnit } from '@/types/database'

type Client = SupabaseClient<Database>

function missingSchema(message: string) {
  return /does not exist|schema cache/i.test(message)
}

function customMap(value: Json) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const custom: Record<string, number> = {}
  for (const [key, item] of Object.entries(value)) {
    const parsed = Number(item)
    if (Number.isFinite(parsed)) custom[key] = parsed
  }
  return custom
}

function measure(
  date: string,
  skillId: string,
  agentId: string | null,
  values: Record<string, number>,
  custom: Json,
): PerfMeasure {
  return { date, skillId, agentId, values, custom: customMap(custom) }
}

function asActivities(value: Json): CapacityActivity[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const record = item as { code?: unknown; minutes?: unknown }
    if (typeof record.code !== 'string') return []
    const minutes = Number(record.minutes)
    return Number.isFinite(minutes) ? [{ code: record.code, minutes }] : []
  })
}

async function loadAgents(supabase: Client, organizationId: string) {
  const full = await supabase
    .from('agents')
    .select('id, full_name, weekly_contract_hours, productive_rate, status')
    .eq('organization_id', organizationId)
  if (!full.error) {
    return (full.data ?? []).map((row) => ({
      id: row.id,
      name: row.full_name,
      weeklyContractHours: Number(row.weekly_contract_hours),
      productiveRate: Number(row.productive_rate ?? 100),
      active: row.status === 'active',
    }))
  }
  if (!missingSchema(full.error.message)) throw new Error(full.error.message)
  const legacy = await supabase
    .from('agents')
    .select('id, full_name, weekly_contract_hours, status')
    .eq('organization_id', organizationId)
  if (legacy.error) throw new Error(legacy.error.message)
  return (legacy.data ?? []).map((row) => ({
    id: row.id,
    name: row.full_name,
    weeklyContractHours: Number(row.weekly_contract_hours),
    productiveRate: 100,
    active: row.status === 'active',
  }))
}

async function loadAbsences(supabase: Client, organizationId: string, start: string, end: string) {
  const full = await supabase
    .from('agent_absences')
    .select('agent_id, date, hours, status')
    .eq('organization_id', organizationId)
    .gte('date', start)
    .lte('date', end)
  if (!full.error) {
    return (full.data ?? []).map((row) => ({
      agentId: row.agent_id,
      date: row.date,
      hours: Number(row.hours),
      status: row.status,
    }))
  }
  if (!missingSchema(full.error.message)) return []
  const legacy = await supabase
    .from('agent_absences')
    .select('agent_id, date, hours')
    .eq('organization_id', organizationId)
    .gte('date', start)
    .lte('date', end)
  if (legacy.error) return []
  return (legacy.data ?? []).map((row) => ({
    agentId: row.agent_id,
    date: row.date,
    hours: Number(row.hours),
    status: 'approved',
  }))
}

export async function loadPerfCatalog(supabase: Client, organizationId: string, start: string, end: string): Promise<PerfCatalog> {
  const agents = await loadAgents(supabase, organizationId)
  const [teams, skills, activities, assignments, agentSkills, facts, queues, schedules, holidays, codes] = await Promise.all([
    supabase.from('teams').select('id, name').eq('organization_id', organizationId).order('name'),
    supabase.from('skills').select('id, code, name, activity_id').eq('organization_id', organizationId).order('code'),
    supabase.from('activities').select('id, name, channel_type').eq('organization_id', organizationId),
    supabase.from('agent_assignments').select('id, agent_id, team_id, start_date, end_date').eq('organization_id', organizationId),
    supabase.from('agent_skills').select('agent_id, skill_id').eq('organization_id', organizationId),
    supabase
      .from('fact_agent_daily')
      .select('date, agent_id, skill_id, handled_count, talk_time_sec, hold_time_sec, acw_time_sec, logged_time_sec, available_time_sec, aux_time_sec, transfers_count, fcr_count, csat_score_sum, csat_responses_count, qa_score_sum, qa_eval_count, custom_metrics')
      .eq('organization_id', organizationId)
      .gte('date', start)
      .lte('date', end),
    supabase
      .from('fact_queue_daily')
      .select('date, skill_id, offered_count, handled_count, abandoned_count, sla_answered_count, wait_time_total_sec, backlog_count, reopened_count, custom_metrics')
      .eq('organization_id', organizationId)
      .gte('date', start)
      .lte('date', end),
    supabase
      .from('agent_schedules')
      .select('agent_id, date, shift_code, start_time, end_time, break_start, break_end, intraday_activities')
      .eq('organization_id', organizationId)
      .gte('date', start)
      .lte('date', end),
    supabase.from('org_holidays').select('date, is_unworked').eq('organization_id', organizationId),
    supabase.from('wfm_activity_codes').select('code, is_productive').eq('organization_id', organizationId),
  ])
  const failure = [teams.error, skills.error, activities.error, assignments.error, facts.error, queues.error].find(Boolean)
  if (failure) throw new Error(failure.message)
  const absences = await loadAbsences(supabase, organizationId, start, end)

  const definitionsQuery = await supabase
    .from('kpi_definitions')
    .select('id, code, name, description, channel_type, unit, direction, formula_json, business_tip, source_columns_hint')
    .or(`organization_id.is.null,organization_id.eq.${organizationId}`)
  let schemaReady = true
  let definitionRows = definitionsQuery.data
  if (definitionsQuery.error && missingSchema(definitionsQuery.error.message)) {
    schemaReady = false
    const legacy = await supabase
      .from('kpi_definitions')
      .select('id, code, name, description, channel_type, unit, direction, formula_json')
      .or(`organization_id.is.null,organization_id.eq.${organizationId}`)
    if (legacy.error) throw new Error(legacy.error.message)
    definitionRows = (legacy.data ?? []).map((row) => ({ ...row, business_tip: null, source_columns_hint: null }))
  } else if (definitionsQuery.error) {
    throw new Error(definitionsQuery.error.message)
  }

  const settingsQuery = await supabase
    .from('org_kpi_settings')
    .select('kpi_id, team_id, is_active, target_value')
    .eq('organization_id', organizationId)
  let settingRows: { kpi_id: string; team_id: string | null; is_active: boolean; target_value: number | null }[] = []
  if (settingsQuery.error && missingSchema(settingsQuery.error.message)) {
    schemaReady = false
    const legacy = await supabase.from('org_kpi_settings').select('kpi_id, is_active, target_value').eq('organization_id', organizationId)
    if (legacy.error) throw new Error(legacy.error.message)
    settingRows = (legacy.data ?? []).map((row) => ({ ...row, team_id: null }))
  } else if (settingsQuery.error) {
    throw new Error(settingsQuery.error.message)
  } else {
    settingRows = settingsQuery.data ?? []
  }

  const hoursQuery = await supabase.from('organizations').select('standard_day_hours').eq('id', organizationId).single()
  const brandQuery = await supabase
    .from('organizations')
    .select('brand_primary_color, brand_secondary_color, brand_logo_data_url')
    .eq('id', organizationId)
    .single()
  let standardDayHours = 7.5
  if (!hoursQuery.error && hoursQuery.data) standardDayHours = Number(hoursQuery.data.standard_day_hours ?? 7.5)
  let brand = { primary: '#0F2D46', secondary: '#F4C430', logo: null as string | null }
  if (brandQuery.error && missingSchema(brandQuery.error.message)) schemaReady = false
  else if (!brandQuery.error && brandQuery.data) {
    brand = {
      primary: brandQuery.data.brand_primary_color,
      secondary: brandQuery.data.brand_secondary_color,
      logo: brandQuery.data.brand_logo_data_url,
    }
  }

  const channels = new Map((activities.data ?? []).map((row) => [row.id, row.channel_type as KpiSkillChannel]))
  const assignmentRows = (assignments.data ?? []).map((row) => ({
    id: row.id,
    agentId: row.agent_id,
    teamId: row.team_id,
    startDate: row.start_date,
    endDate: row.end_date,
  }))
  const skillLinks = agentSkills.data ?? []
  const source: PerfSource = {
    agents: agents.map((row) => ({ id: row.id, weeklyContractHours: row.weeklyContractHours })),
    skills: (skills.data ?? []).map((row) => ({
      id: row.id,
      activityId: row.activity_id,
      channel: channels.get(row.activity_id) ?? null,
    })),
    assignments: assignmentRows,
    agentSkillIds: skillLinks.map((row) => ({ agentId: row.agent_id, skillId: row.skill_id })),
    absences,
    agentFacts: (facts.data ?? []).map((row) =>
      measure(row.date, row.skill_id, row.agent_id, {
        handled_count: row.handled_count,
        talk_time_sec: row.talk_time_sec,
        hold_time_sec: row.hold_time_sec,
        acw_time_sec: row.acw_time_sec,
        logged_time_sec: row.logged_time_sec,
        available_time_sec: row.available_time_sec,
        aux_time_sec: row.aux_time_sec,
        transfers_count: row.transfers_count,
        fcr_count: row.fcr_count,
        csat_score_sum: Number(row.csat_score_sum),
        csat_responses_count: row.csat_responses_count,
        qa_score_sum: Number(row.qa_score_sum),
        qa_eval_count: row.qa_eval_count,
      }, row.custom_metrics),
    ),
    queueFacts: (queues.data ?? []).map((row) =>
      measure(row.date, row.skill_id, null, {
        offered_count: row.offered_count,
        handled_count: row.handled_count,
        abandoned_count: row.abandoned_count,
        sla_answered_count: row.sla_answered_count,
        wait_time_total_sec: row.wait_time_total_sec,
        backlog_count: row.backlog_count,
        reopened_count: row.reopened_count,
      }, row.custom_metrics),
    ),
  }

  const scheduleRows: CapacitySchedule[] =
    schedules.error || !schedules.data
      ? []
      : schedules.data.map((row) => ({
          agentId: row.agent_id,
          date: row.date,
          shiftCode: row.shift_code,
          startTime: row.start_time,
          endTime: row.end_time,
          breakStart: row.break_start,
          breakEnd: row.break_end,
          activities: asActivities(row.intraday_activities),
        }))
  const capacity: Omit<CapacityInput, 'dates'> = {
    agents: agents.map((row) => ({
      id: row.id,
      weeklyContractHours: row.weeklyContractHours,
      productiveRate: row.productiveRate,
      active: row.active,
      skillIds: skillLinks.filter((link) => link.agent_id === row.id).map((link) => link.skill_id),
      teamId: currentAssignment(assignmentRows, row.id, end)?.teamId ?? null,
    })),
    absences,
    schedules: scheduleRows,
    holidays: holidays.error || !holidays.data ? [] : holidays.data.map((row) => ({ date: row.date, unworked: row.is_unworked })),
    offFlowCodes: new Set((codes.data ?? []).filter((row) => !row.is_productive).map((row) => row.code)),
    skillActivityIds: new Map(source.skills.map((skill) => [skill.id, skill.activityId])),
    standardDayHours,
  }

  const definitions: PerfDefinition[] = (definitionRows ?? []).map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    channel: row.channel_type as KpiChannel,
    unit: row.unit as KpiUnit,
    direction: row.direction as KpiDirection,
    formula: row.formula_json,
    tip: row.business_tip,
    hint: row.source_columns_hint,
  }))
  const settings: PerfSetting[] = settingRows.map((row) => ({
    kpiId: row.kpi_id,
    teamId: row.team_id,
    active: row.is_active,
    target: row.target_value == null ? null : Number(row.target_value),
  }))

  return {
    source,
    definitions,
    settings,
    teams: (teams.data ?? []).map((row) => ({ id: row.id, name: row.name })),
    skills: (skills.data ?? []).map((row) => ({ id: row.id, code: row.code, name: row.name, activityId: row.activity_id })),
    activities: (activities.data ?? []).map((row) => ({ id: row.id, name: row.name })),
    agents: agents.map((row) => ({ id: row.id, name: row.name })),
    capacity,
    brand,
    schemaReady,
  }
}
