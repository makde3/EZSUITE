import type { CapacityInput } from '@/lib/people/capacity'
import type { PerfSource } from '@/lib/perf/engine'
import type { KpiChannel, KpiDirection, KpiUnit } from '@/types/database'

export type PerfKpi = {
  id: string
  code: string
  name: string
  description: string
  channel: KpiChannel
  unit: KpiUnit
  direction: KpiDirection
  formula: unknown
  tip: string | null
  hint: string | null
  active: boolean
  target: number | null
}

export type PerfSetting = {
  kpiId: string
  teamId: string | null
  active: boolean
  target: number | null
}

export type PerfDefinition = Omit<PerfKpi, 'active' | 'target'>

export type PerfCatalog = {
  source: PerfSource
  definitions: PerfDefinition[]
  settings: PerfSetting[]
  teams: { id: string; name: string }[]
  skills: { id: string; code: string; name: string; activityId: string }[]
  activities: { id: string; name: string }[]
  agents: { id: string; name: string }[]
  capacity: Omit<CapacityInput, 'dates'>
  brand: { primary: string; secondary: string; logo: string | null }
  schemaReady: boolean
}

export function resolveKpis(catalog: Pick<PerfCatalog, 'definitions' | 'settings'>, teamId: string | null): PerfKpi[] {
  return catalog.definitions.map((definition) => {
    const team = catalog.settings.find((row) => row.kpiId === definition.id && row.teamId === teamId)
    const organization = catalog.settings.find((row) => row.kpiId === definition.id && row.teamId == null)
    const chosen = team ?? organization
    return { ...definition, active: chosen?.active ?? false, target: chosen?.target ?? null }
  })
}

export type PerfScope = {
  start: string
  end: string
  teamId: string | null
  skillId: string | null
  activityId: string | null
}
