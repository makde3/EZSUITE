import type { SupabaseClient } from '@supabase/supabase-js'
import { planTeamMove, type AssignmentSpan } from '@/lib/people/assignment'
import { todayIso } from '@/lib/people/dates'
import type { HrRow } from '@/lib/people/hr-file'
import type { FactNumbers } from '@/lib/people/metrics'
import { UPSERT_CONFLICT, type AgentStatus, type Database } from '@/types/database'

export type PeopleClient = SupabaseClient<Database>

export type PeopleAgent = {
  id: string
  employeeCode: string
  fullName: string
  email: string | null
  weeklyContractHours: number
  status: AgentStatus
  needsCompletion: boolean
  site: string | null
  contractType: string
  entryDate: string | null
  productiveRate: number
}

export type PeopleTeam = {
  id: string
  code: string | null
  name: string
  managerName: string | null
  managerEmail: string | null
}

export type PeopleAssignment = AssignmentSpan & { agentId: string }

export type PeopleSkill = {
  id: string
  code: string
  name: string
  isActive: boolean
  activityId: string
}

export type PeopleAgentSkill = {
  id: string
  agentId: string
  skillId: string
  acquiredDate: string
  proficiencyLevel: number
}

export type PeopleActivity = {
  id: string
  code: string
  name: string
  channelType: string
}

export type PeopleCatalog = {
  agents: PeopleAgent[]
  teams: PeopleTeam[]
  assignments: PeopleAssignment[]
  skills: PeopleSkill[]
  agentSkills: PeopleAgentSkill[]
  activities: PeopleActivity[]
}

export type PeopleAbsence = {
  id: string
  date: string
  absenceType: string
  hours: number
  status: string
  dayPart: string
}

function asNumber(value: number | string) {
  return typeof value === 'number' ? value : Number(value)
}

function dbError(error: { code?: string; message: string }) {
  if (error.code === '23505') return 'Cet élément existe déjà.'
  if (error.code === '23503') return 'Cet élément est encore utilisé.'
  if (error.code === '23P01') return 'Cette affectation chevauche une période existante.'
  return error.message
}

function missingColumn(message: string) {
  return /does not exist|schema cache/i.test(message)
}

async function loadAgentRows(supabase: PeopleClient, organizationId: string): Promise<PeopleAgent[]> {
  const full = await supabase
    .from('agents')
    .select(
      'id, employee_code, full_name, email, weekly_contract_hours, status, needs_completion, site, contract_type, entry_date, productive_rate',
    )
    .eq('organization_id', organizationId)
    .order('full_name')
  if (!full.error) {
    return (full.data ?? []).map((row) => ({
      id: row.id,
      employeeCode: row.employee_code,
      fullName: row.full_name,
      email: row.email,
      weeklyContractHours: asNumber(row.weekly_contract_hours),
      status: row.status,
      needsCompletion: row.needs_completion,
      site: row.site,
      contractType: row.contract_type,
      entryDate: row.entry_date,
      productiveRate: row.productive_rate,
    }))
  }
  if (!missingColumn(full.error.message)) throw new Error(full.error.message)
  const legacy = await supabase
    .from('agents')
    .select('id, employee_code, full_name, email, weekly_contract_hours, status, needs_completion')
    .eq('organization_id', organizationId)
    .order('full_name')
  if (legacy.error) throw new Error(legacy.error.message)
  return (legacy.data ?? []).map((row) => ({
    id: row.id,
    employeeCode: row.employee_code,
    fullName: row.full_name,
    email: row.email,
    weeklyContractHours: asNumber(row.weekly_contract_hours),
    status: row.status,
    needsCompletion: row.needs_completion,
    site: null,
    contractType: 'CDI',
    entryDate: null,
    productiveRate: 100,
  }))
}

async function loadTeamRows(supabase: PeopleClient, organizationId: string): Promise<PeopleTeam[]> {
  const full = await supabase
    .from('teams')
    .select('id, code, name, manager_name, manager_email')
    .eq('organization_id', organizationId)
    .order('name')
  if (!full.error) {
    return (full.data ?? []).map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      managerName: row.manager_name,
      managerEmail: row.manager_email,
    }))
  }
  if (!missingColumn(full.error.message)) throw new Error(full.error.message)
  const legacy = await supabase
    .from('teams')
    .select('id, name, manager_name, manager_email')
    .eq('organization_id', organizationId)
    .order('name')
  if (legacy.error) throw new Error(legacy.error.message)
  return (legacy.data ?? []).map((row) => ({
    id: row.id,
    code: null,
    name: row.name,
    managerName: row.manager_name,
    managerEmail: row.manager_email,
  }))
}

export async function loadPeopleCatalog(
  supabase: PeopleClient,
  organizationId: string,
): Promise<PeopleCatalog> {
  const [agents, teams, assignments, skills, agentSkills, activities] = await Promise.all([
    loadAgentRows(supabase, organizationId),
    loadTeamRows(supabase, organizationId),
    supabase
      .from('agent_assignments')
      .select('id, agent_id, team_id, start_date, end_date')
      .eq('organization_id', organizationId),
    supabase
      .from('skills')
      .select('id, code, name, is_active, activity_id')
      .eq('organization_id', organizationId)
      .order('code'),
    supabase
      .from('agent_skills')
      .select('id, agent_id, skill_id, acquired_date, proficiency_level')
      .eq('organization_id', organizationId),
    supabase.from('activities').select('id, code, name, channel_type').eq('organization_id', organizationId).order('name'),
  ])

  const failed = [assignments.error, skills.error, agentSkills.error, activities.error].find(Boolean)
  if (failed) throw new Error(failed.message)

  return {
    agents,
    teams,
    assignments: (assignments.data ?? []).map((row) => ({
      id: row.id,
      agentId: row.agent_id,
      teamId: row.team_id,
      startDate: row.start_date,
      endDate: row.end_date,
    })),
    skills: (skills.data ?? []).map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      isActive: row.is_active,
      activityId: row.activity_id,
    })),
    agentSkills: (agentSkills.data ?? []).map((row) => ({
      id: row.id,
      agentId: row.agent_id,
      skillId: row.skill_id,
      acquiredDate: row.acquired_date,
      proficiencyLevel: row.proficiency_level,
    })),
    activities: (activities.data ?? []).map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      channelType: row.channel_type,
    })),
  }
}

export async function createAgent(
  supabase: PeopleClient,
  input: {
    organizationId: string
    code: string
    name: string
    email: string | null
    hours: number
    status: Extract<AgentStatus, 'active' | 'onboarding'>
    teamId: string | null
    startDate: string
  },
) {
  const { data, error } = await supabase
    .from('agents')
    .insert({
      organization_id: input.organizationId,
      employee_code: input.code,
      full_name: input.name,
      email: input.email,
      weekly_contract_hours: input.hours,
      status: input.status,
      needs_completion: false,
    })
    .select('id')
    .single()
  if (error || !data) throw new Error(error ? dbError(error) : 'Création impossible.')

  if (input.teamId) {
    const assigned = await assignAgents(supabase, {
      organizationId: input.organizationId,
      agentIds: [data.id],
      teamId: input.teamId,
      startDate: input.startDate,
    })
    if (assigned.failures.length > 0) throw new Error(assigned.failures[0])
  }
  return data.id
}

export async function updateAgentProfile(
  supabase: PeopleClient,
  input: {
    organizationId: string
    agentId: string
    name: string
    email: string | null
    hours: number
    status: AgentStatus
    site: string | null
    contractType: string
    entryDate: string | null
    productiveRate: number
  },
) {
  const { error } = await supabase
    .from('agents')
    .update({
      full_name: input.name,
      email: input.email,
      weekly_contract_hours: input.hours,
      status: input.status,
      site: input.site,
      contract_type: input.contractType,
      entry_date: input.entryDate,
      productive_rate: input.productiveRate,
      needs_completion: false,
    })
    .eq('organization_id', input.organizationId)
    .eq('id', input.agentId)
  if (error) throw new Error(dbError(error))
}

async function applyMove(
  supabase: PeopleClient,
  organizationId: string,
  agentId: string,
  teamId: string,
  startDate: string,
  rows: AssignmentSpan[],
) {
  const plan = planTeamMove(rows, teamId, startDate)
  if (plan.kind === 'error') throw new Error(plan.message)
  if (plan.kind === 'unchanged') return
  if (plan.kind === 'replace-open') {
    const removed = await supabase
      .from('agent_assignments')
      .delete()
      .eq('organization_id', organizationId)
      .eq('id', plan.deleteId)
    if (removed.error) throw new Error(dbError(removed.error))
  }
  if (plan.kind === 'close-and-insert') {
    const closed = await supabase
      .from('agent_assignments')
      .update({ end_date: plan.closeEnd })
      .eq('organization_id', organizationId)
      .eq('id', plan.closeId)
    if (closed.error) throw new Error(dbError(closed.error))
  }
  const inserted = await supabase.from('agent_assignments').insert({
    organization_id: organizationId,
    agent_id: agentId,
    team_id: teamId,
    start_date: startDate,
    end_date: null,
  })
  if (inserted.error) throw new Error(dbError(inserted.error))
}

export async function assignAgents(
  supabase: PeopleClient,
  input: {
    organizationId: string
    agentIds: string[]
    teamId: string
    startDate: string
  },
) {
  const { data, error } = await supabase
    .from('agent_assignments')
    .select('id, agent_id, team_id, start_date, end_date')
    .eq('organization_id', input.organizationId)
    .in('agent_id', input.agentIds)
  if (error) throw new Error(error.message)

  const byAgent = new Map<string, AssignmentSpan[]>()
  for (const row of data ?? []) {
    const list = byAgent.get(row.agent_id) ?? []
    list.push({
      id: row.id,
      teamId: row.team_id,
      startDate: row.start_date,
      endDate: row.end_date,
    })
    byAgent.set(row.agent_id, list)
  }

  const failures: string[] = []
  const done: string[] = []
  for (const agentId of input.agentIds) {
    try {
      await applyMove(
        supabase,
        input.organizationId,
        agentId,
        input.teamId,
        input.startDate,
        byAgent.get(agentId) ?? [],
      )
      done.push(agentId)
    } catch (caught) {
      failures.push(caught instanceof Error ? caught.message : 'Affectation impossible.')
    }
  }

  if (done.length > 0) {
    const cleared = await supabase
      .from('agents')
      .update({ needs_completion: false })
      .eq('organization_id', input.organizationId)
      .in('id', done)
    if (cleared.error) throw new Error(cleared.error.message)
  }

  return { done: done.length, failures }
}

export async function upsertAgentSkills(
  supabase: PeopleClient,
  input: {
    organizationId: string
    agentIds: string[]
    skillId: string
    acquiredDate: string
    proficiencyLevel: number
  },
) {
  const { error } = await supabase.from('agent_skills').upsert(
    input.agentIds.map((agentId) => ({
      organization_id: input.organizationId,
      agent_id: agentId,
      skill_id: input.skillId,
      acquired_date: input.acquiredDate,
      proficiency_level: input.proficiencyLevel,
    })),
    { onConflict: UPSERT_CONFLICT.agentSkills },
  )
  if (error) throw new Error(dbError(error))
}

export async function removeAgentSkill(
  supabase: PeopleClient,
  organizationId: string,
  agentSkillId: string,
) {
  const { error } = await supabase
    .from('agent_skills')
    .delete()
    .eq('organization_id', organizationId)
    .eq('id', agentSkillId)
  if (error) throw new Error(dbError(error))
}

export async function loadAbsences(
  supabase: PeopleClient,
  organizationId: string,
  agentId: string,
): Promise<PeopleAbsence[]> {
  const full = await supabase
    .from('agent_absences')
    .select('id, date, absence_type, hours, status, day_part')
    .eq('organization_id', organizationId)
    .eq('agent_id', agentId)
    .order('date', { ascending: false })
  if (!full.error) {
    return (full.data ?? []).map((row) => ({
      id: row.id,
      date: row.date,
      absenceType: row.absence_type,
      hours: asNumber(row.hours),
      status: row.status,
      dayPart: row.day_part,
    }))
  }
  if (!missingColumn(full.error.message)) throw new Error(full.error.message)
  const legacy = await supabase
    .from('agent_absences')
    .select('id, date, absence_type, hours')
    .eq('organization_id', organizationId)
    .eq('agent_id', agentId)
    .order('date', { ascending: false })
  if (legacy.error) throw new Error(legacy.error.message)
  return (legacy.data ?? []).map((row) => ({
    id: row.id,
    date: row.date,
    absenceType: row.absence_type,
    hours: asNumber(row.hours),
    status: 'approved',
    dayPart: 'full',
  }))
}

export async function upsertAbsences(
  supabase: PeopleClient,
  input: {
    organizationId: string
    agentId: string
    dates: string[]
    absenceType: string
    hours: number
    status?: string
    dayPart?: string
  },
) {
  const rows = input.dates.map((date) => ({
    organization_id: input.organizationId,
    agent_id: input.agentId,
    date,
    absence_type: input.absenceType,
    hours: input.hours,
    status: input.status ?? 'pending',
    day_part: input.dayPart ?? 'full',
  }))
  for (let index = 0; index < rows.length; index += 200) {
    const { error } = await supabase
      .from('agent_absences')
      .upsert(rows.slice(index, index + 200), { onConflict: UPSERT_CONFLICT.agentAbsences })
    if (error) throw new Error(dbError(error))
  }
}

export async function deleteAbsences(
  supabase: PeopleClient,
  organizationId: string,
  ids: string[],
) {
  const { error } = await supabase
    .from('agent_absences')
    .delete()
    .eq('organization_id', organizationId)
    .in('id', ids)
  if (error) throw new Error(dbError(error))
}

export async function loadFacts(
  supabase: PeopleClient,
  organizationId: string,
  agentIds: string[],
  year: number,
): Promise<FactNumbers[]> {
  if (agentIds.length === 0) return []
  const rows: FactNumbers[] = []
  const pageSize = 1000
  for (let from = 0; from < 20000; from += pageSize) {
    const { data, error } = await supabase
      .from('fact_agent_daily')
      .select(
        'agent_id, skill_id, date, handled_count, talk_time_sec, hold_time_sec, acw_time_sec, logged_time_sec, csat_score_sum, csat_responses_count',
      )
      .eq('organization_id', organizationId)
      .in('agent_id', agentIds)
      .gte('date', `${year}-01-01`)
      .lte('date', `${year}-12-31`)
      .order('date')
      .range(from, from + pageSize - 1)
    if (error) throw new Error(error.message)
    for (const row of data ?? []) {
      rows.push({
        agentId: row.agent_id,
        skillId: row.skill_id,
        date: row.date,
        handled: row.handled_count,
        handleSec: row.talk_time_sec + row.hold_time_sec + row.acw_time_sec,
        loggedSec: row.logged_time_sec,
        csatSum: asNumber(row.csat_score_sum),
        csatCount: row.csat_responses_count,
      })
    }
    if ((data ?? []).length < pageSize) break
  }
  return rows
}

export async function saveTeam(
  supabase: PeopleClient,
  input: {
    organizationId: string
    id: string | null
    code: string | null
    name: string
    managerName: string | null
    managerEmail: string | null
  },
) {
  if (input.id) {
    const { error } = await supabase
      .from('teams')
      .update({
        code: input.code,
        name: input.name,
        manager_name: input.managerName,
        manager_email: input.managerEmail,
      })
      .eq('organization_id', input.organizationId)
      .eq('id', input.id)
    if (error) throw new Error(dbError(error))
    return
  }
  const { error } = await supabase.from('teams').insert({
    organization_id: input.organizationId,
    code: input.code,
    name: input.name,
    manager_name: input.managerName,
    manager_email: input.managerEmail,
  })
  if (error) throw new Error(dbError(error))
}

export async function deleteAgent(supabase: PeopleClient, organizationId: string, agentId: string) {
  const { error } = await supabase.from('agents').delete().eq('organization_id', organizationId).eq('id', agentId)
  if (error) {
    throw new Error(
      error.code === '23503'
        ? 'Cet agent a encore des faits, des absences ou des affectations.'
        : dbError(error),
    )
  }
}

export async function setAbsenceStatus(
  supabase: PeopleClient,
  organizationId: string,
  ids: string[],
  status: 'approved' | 'pending' | 'cancelled',
) {
  const { error } = await supabase
    .from('agent_absences')
    .update({ status })
    .eq('organization_id', organizationId)
    .in('id', ids)
  if (error) throw new Error(dbError(error))
}

export async function deleteTeam(supabase: PeopleClient, organizationId: string, teamId: string) {
  const { error } = await supabase
    .from('teams')
    .delete()
    .eq('organization_id', organizationId)
    .eq('id', teamId)
  if (error) throw new Error(error.code === '23503' ? 'Cette équipe a encore des affectations.' : dbError(error))
}

export async function importHrRoster(
  supabase: PeopleClient,
  organizationId: string,
  rows: HrRow[],
  startDate = todayIso(),
) {
  const { data: teamRows, error: teamError } = await supabase
    .from('teams')
    .select('id, name')
    .eq('organization_id', organizationId)
  if (teamError) throw new Error(teamError.message)

  const teamIdByName = new Map((teamRows ?? []).map((team) => [team.name.toLocaleLowerCase('fr'), team.id]))
  for (const name of new Set(rows.flatMap((row) => (row.teamName ? [row.teamName] : [])))) {
    const key = name.toLocaleLowerCase('fr')
    if (teamIdByName.has(key)) continue
    const { data, error } = await supabase
      .from('teams')
      .insert({
        organization_id: organizationId,
        name,
        manager_name: null,
        manager_email: null,
      })
      .select('id')
      .single()
    if (error || !data) throw new Error(error ? dbError(error) : 'Création d’équipe impossible.')
    teamIdByName.set(key, data.id)
  }

  const codes = rows.map((row) => row.code)
  const { data: existing, error: existingError } = await supabase
    .from('agents')
    .select('employee_code, status')
    .eq('organization_id', organizationId)
    .in('employee_code', codes)
  if (existingError) throw new Error(existingError.message)
  const statusByCode = new Map((existing ?? []).map((agent) => [agent.employee_code, agent.status]))

  for (let index = 0; index < rows.length; index += 400) {
    const slice = rows.slice(index, index + 400)
    const { error } = await supabase.from('agents').upsert(
      slice.map((row) => ({
        organization_id: organizationId,
        employee_code: row.code,
        full_name: row.name,
        email: row.email,
        weekly_contract_hours: row.hours,
        status: statusByCode.get(row.code) ?? 'active',
        needs_completion: false,
      })),
      { onConflict: UPSERT_CONFLICT.agents },
    )
    if (error) throw new Error(dbError(error))
  }

  const { data: agents, error: agentError } = await supabase
    .from('agents')
    .select('id, employee_code')
    .eq('organization_id', organizationId)
    .in('employee_code', codes)
  if (agentError) throw new Error(agentError.message)
  const idByCode = new Map((agents ?? []).map((agent) => [agent.employee_code, agent.id]))

  const failures: string[] = []
  let assigned = 0
  for (const row of rows) {
    if (!row.teamName) continue
    const agentId = idByCode.get(row.code)
    const teamId = teamIdByName.get(row.teamName.toLocaleLowerCase('fr'))
    if (!agentId || !teamId) {
      failures.push(`${row.code} : équipe introuvable après import.`)
      continue
    }
    const result = await assignAgents(supabase, {
      organizationId,
      agentIds: [agentId],
      teamId,
      startDate,
    })
    assigned += result.done
    failures.push(...result.failures.map((message) => `${row.code} : ${message}`))
  }

  return { upserted: rows.length, assigned, failures }
}
