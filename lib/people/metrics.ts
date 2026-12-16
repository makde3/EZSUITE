export type FactNumbers = {
  agentId: string
  skillId: string
  date: string
  handled: number
  handleSec: number
  loggedSec: number
  csatSum: number
  csatCount: number
}

export type PerformanceMetrics = {
  volume: number
  ahtSec: number | null
  occupancy: number | null
  csat: number | null
}

export function summarizeFacts(rows: FactNumbers[]): PerformanceMetrics {
  let volume = 0
  let handleSec = 0
  let loggedSec = 0
  let csatSum = 0
  let csatCount = 0
  for (const row of rows) {
    volume += row.handled
    handleSec += row.handleSec
    loggedSec += row.loggedSec
    csatSum += row.csatSum
    csatCount += row.csatCount
  }
  return {
    volume,
    ahtSec: volume > 0 ? handleSec / volume : null,
    occupancy: loggedSec > 0 ? (handleSec / loggedSec) * 100 : null,
    csat: csatCount > 0 ? csatSum / csatCount : null,
  }
}

export function formatDuration(seconds: number | null) {
  if (seconds == null || !Number.isFinite(seconds)) return '—'
  const total = Math.round(seconds)
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60)
    return `${hours} h ${String(minutes % 60).padStart(2, '0')} min`
  }
  return `${minutes} min ${String(rest).padStart(2, '0')} s`
}

export function formatPercent(value: number | null) {
  if (value == null || !Number.isFinite(value)) return '—'
  return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(value)} %`
}

export function formatScore(value: number | null) {
  if (value == null || !Number.isFinite(value)) return '—'
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(value)
}

export function formatCount(value: number) {
  return new Intl.NumberFormat('fr-FR').format(value)
}
