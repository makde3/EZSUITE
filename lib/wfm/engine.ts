import { shiftIsoDate } from '@/lib/people/dates'

export type FlowKind = 'hot' | 'cold'
export type ForecastModel = 'auto' | 'seasonal' | 'ml' | 'hybrid'
export type HorizonMonths = 1 | 3 | 6 | 12
export type PlanGrain = 'day' | 'week' | 'month'

export type HistoryPoint = {
  date: string
  skillId: string
  offered: number
}

export type QueueParam = {
  skillId: string
  flow: FlowKind
  ahtSec: number
  sla: number
  targetAnswerSec: number
  maxOccupancy: number
  shrinkage: number
  openHours: number
  standardDayHours: number
  backlog: number
  treatmentHours: number
}

export type EventAdjustment = {
  id: string
  label: string
  start: string
  end: string
  percent: number
}

export type HolidayMark = {
  date: string
  name: string
  unworked: boolean
}

export type PlanDay = {
  date: string
  skillId: string
  volume: number
  requiredFte: number
  plannedFte: number
  holiday: 'off' | 'worked' | null
  holidayName: string | null
}

export type PlanRow = {
  key: string
  label: string
  volume: number
  requiredFte: number
  plannedFte: number
  holiday: 'off' | 'worked' | null
  holidayName: string | null
}

export function mondayIndex(iso: string) {
  const [year, month, day] = iso.split('-').map(Number)
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  return weekday === 0 ? 6 : weekday - 1
}

export function coverageRatio(planned: number, required: number) {
  if (required <= 0) return null
  return planned / required
}

export function aggregatePlan(days: PlanDay[], grain: PlanGrain): PlanRow[] {
  const groups = new Map<string, PlanDay[]>()
  for (const day of days) {
    const key = grain === 'month' ? day.date.slice(0, 7) : grain === 'week' ? shiftIsoDate(day.date, -mondayIndex(day.date)) : day.date
    const list = groups.get(key) ?? []
    list.push(day)
    groups.set(key, list)
  }
  return [...groups.entries()].map(([key, rows]) => {
    const count = rows.length || 1
    const single = grain === 'day' ? rows[0] : null
    return {
      key,
      label: key,
      volume: rows.reduce((sum, row) => sum + row.volume, 0),
      requiredFte: rows.reduce((sum, row) => sum + row.requiredFte, 0) / count,
      plannedFte: rows.reduce((sum, row) => sum + row.plannedFte, 0) / count,
      holiday: single?.holiday ?? null,
      holidayName: single?.holidayName ?? null,
    }
  })
}

export function sumByDate(days: PlanDay[]): PlanDay[] {
  const groups = new Map<string, PlanDay>()
  for (const day of days) {
    const current = groups.get(day.date)
    if (!current) {
      groups.set(day.date, { ...day, skillId: 'all' })
      continue
    }
    current.volume += day.volume
    current.requiredFte += day.requiredFte
    current.plannedFte += day.plannedFte
  }
  return [...groups.values()].sort((left, right) => left.date.localeCompare(right.date))
}
