import { eachIsoDate } from '@/lib/people/dates'

export type CapacityAgent = {
  id: string
  weeklyContractHours: number
  productiveRate: number
  active: boolean
  skillIds: string[]
  teamId: string | null
}

export type CapacityAbsence = {
  agentId: string
  date: string
  hours: number
  status: string
}

export type CapacityActivity = {
  code: string
  minutes: number
}

export type CapacitySchedule = {
  agentId: string
  date: string
  shiftCode: string
  startTime: string | null
  endTime: string | null
  breakStart: string | null
  breakEnd: string | null
  activities: CapacityActivity[]
}

export type CapacityInput = {
  agents: CapacityAgent[]
  absences: CapacityAbsence[]
  schedules: CapacitySchedule[]
  holidays: { date: string; unworked: boolean }[]
  offFlowCodes: ReadonlySet<string>
  skillActivityIds: ReadonlyMap<string, string>
  dates: string[]
  standardDayHours: number
}

export type TeamSkillFte = {
  teamId: string | null
  skillId: string | null
  netFte: number
}

export type CapacitySnapshot = {
  grossFte: number
  netFte: number
  shrinkageRate: number | null
  absenteeismRate: number | null
  lunchCoverage: number | null
  versatility: number | null
  byTeamSkill: TeamSkillFte[]
}

function average(values: number[]) {
  if (values.length === 0) return 0
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function clockMinutes(value: string) {
  const [hour, minute] = value.slice(0, 5).split(':').map(Number)
  return hour * 60 + minute
}

function presentAt(schedule: CapacitySchedule, minute: number) {
  if (schedule.shiftCode.toUpperCase() === 'FERM') return false
  if (!schedule.startTime || !schedule.endTime) return false
  const start = clockMinutes(schedule.startTime)
  const end = clockMinutes(schedule.endTime)
  if (minute < start || minute >= end) return false
  if (schedule.breakStart && schedule.breakEnd) {
    const breakStart = clockMinutes(schedule.breakStart)
    const breakEnd = clockMinutes(schedule.breakEnd)
    if (minute >= breakStart && minute < breakEnd) return false
  }
  return true
}

export function formatFte(value: number) {
  return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)
}

export function formatRate(value: number | null) {
  if (value == null || !Number.isFinite(value)) return '—'
  return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(value * 100)} %`
}

export function enumeratePeriod(start: string, end: string) {
  return eachIsoDate(start, end, false).filter((date) => date <= end)
}

export function computeCapacity(input: CapacityInput): CapacitySnapshot {
  const standard = input.standardDayHours > 0 ? input.standardDayHours : 7.5
  const active = input.agents.filter((agent) => agent.active)
  const grossFte = active.reduce((sum, agent) => sum + agent.weeklyContractHours / 35, 0)
  const unworked = new Set(input.holidays.filter((holiday) => holiday.unworked).map((holiday) => holiday.date))
  const dates = input.dates.length > 0 ? input.dates : []

  const absenceByKey = new Map<string, number>()
  for (const absence of input.absences) {
    if (absence.status !== 'approved') continue
    const key = `${absence.agentId}|${absence.date}`
    absenceByKey.set(key, (absenceByKey.get(key) ?? 0) + absence.hours)
  }
  const scheduleByKey = new Map(input.schedules.map((schedule) => [`${schedule.agentId}|${schedule.date}`, schedule]))

  const dailyNet: number[] = []
  const dailyAbsence: number[] = []
  const dailyShrink: number[] = []
  const skillTotals = new Map<string, number>()
  const lunchDays: number[] = []

  for (const date of dates) {
    if (unworked.has(date)) {
      dailyNet.push(0)
      dailyAbsence.push(0)
      dailyShrink.push(0)
      continue
    }

    let net = 0
    let absent = 0
    let shrink = 0
    const scheduled: CapacitySchedule[] = []

    for (const agent of active) {
      const base = (agent.weeklyContractHours / 35) * (agent.productiveRate / 100)
      const schedule = scheduleByKey.get(`${agent.id}|${date}`)
      if (schedule?.shiftCode.toUpperCase() === 'FERM') continue
      if (schedule && schedule.shiftCode.toUpperCase() !== 'FERM' && schedule.startTime && schedule.endTime) {
        scheduled.push(schedule)
      }
      const absenceHours = absenceByKey.get(`${agent.id}|${date}`) ?? 0
      const absenceFraction = Math.min(1, absenceHours / standard)
      const offMinutes = (schedule?.activities ?? [])
        .filter((activity) => input.offFlowCodes.has(activity.code))
        .reduce((sum, activity) => sum + activity.minutes, 0)
      const offFraction = Math.min(1, offMinutes / 60 / standard)
      const dayNet = Math.max(0, base * (1 - absenceFraction - offFraction))
      const dayAbsence = base * absenceFraction
      const dayShrink = base * Math.min(offFraction, 1 - absenceFraction)
      net += dayNet
      absent += dayAbsence
      shrink += dayShrink

      const skills = agent.skillIds.length > 0 ? agent.skillIds : [null]
      const share = dayNet / skills.length
      for (const skillId of skills) {
        const key = `${agent.teamId ?? ''}|${skillId ?? ''}`
        skillTotals.set(key, (skillTotals.get(key) ?? 0) + share)
      }
    }

    dailyNet.push(net)
    dailyAbsence.push(absent)
    dailyShrink.push(shrink)

    if (scheduled.length > 0) {
      let worst = 1
      for (let minute = 12 * 60; minute < 14 * 60; minute += 15) {
        const present = scheduled.filter((schedule) => presentAt(schedule, minute)).length
        worst = Math.min(worst, present / scheduled.length)
      }
      lunchDays.push(worst)
    }
  }

  const divisor = dates.length > 0 ? dates.length : 1
  const byTeamSkill = [...skillTotals.entries()].map(([key, total]) => {
    const [teamId, skillId] = key.split('|')
    return {
      teamId: teamId || null,
      skillId: skillId || null,
      netFte: total / divisor,
    }
  })

  const versatile = active.filter((agent) => {
    if (agent.skillIds.length >= 2) return true
    const activities = new Set(
      agent.skillIds.map((skillId) => input.skillActivityIds.get(skillId)).filter((value): value is string => Boolean(value)),
    )
    return activities.size >= 2
  }).length

  return {
    grossFte,
    netFte: dates.length > 0 ? average(dailyNet) : 0,
    shrinkageRate: grossFte > 0 && dates.length > 0 ? average(dailyShrink) / grossFte : null,
    absenteeismRate: grossFte > 0 && dates.length > 0 ? average(dailyAbsence) / grossFte : null,
    lunchCoverage: lunchDays.length > 0 ? Math.min(...lunchDays) : null,
    versatility: active.length > 0 ? versatile / active.length : null,
    byTeamSkill,
  }
}
