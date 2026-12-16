import { formatIsoFr, shiftIsoDate } from '@/lib/people/dates'

export type AssignmentSpan = {
  id: string
  teamId: string
  startDate: string
  endDate: string | null
}

export type MovePlan =
  | { kind: 'unchanged' }
  | { kind: 'replace-open'; deleteId: string }
  | { kind: 'close-and-insert'; closeId: string; closeEnd: string }
  | { kind: 'insert' }
  | { kind: 'error'; message: string }

export function planTeamMove(rows: AssignmentSpan[], teamId: string, startDate: string): MovePlan {
  const future = rows
    .filter((row) => row.startDate > startDate)
    .sort((left, right) => left.startDate.localeCompare(right.startDate))
  if (future.length > 0) {
    return {
      kind: 'error',
      message: `Une affectation ultérieure commence le ${formatIsoFr(future[0].startDate)}. Une période ouverte à partir de cette date la chevaucherait.`,
    }
  }

  const sameDay = rows.filter((row) => row.startDate === startDate)
  if (sameDay.length > 1) {
    return { kind: 'error', message: 'Plusieurs affectations commencent à cette date.' }
  }

  const exact = sameDay[0]
  const previous = rows
    .filter((row) => row.startDate < startDate && (row.endDate == null || row.endDate >= startDate))
    .sort((left, right) => right.startDate.localeCompare(left.startDate))[0]

  if (exact && exact.endDate != null) {
    return { kind: 'error', message: 'Une affectation déjà close commence à cette date.' }
  }
  if (exact && previous) {
    return { kind: 'error', message: 'Cette date chevauche déjà deux affectations.' }
  }
  if (exact) {
    if (exact.teamId === teamId) return { kind: 'unchanged' }
    return { kind: 'replace-open', deleteId: exact.id }
  }
  if (previous) {
    if (previous.teamId === teamId && previous.endDate == null) return { kind: 'unchanged' }
    return {
      kind: 'close-and-insert',
      closeId: previous.id,
      closeEnd: shiftIsoDate(startDate, -1),
    }
  }
  return { kind: 'insert' }
}

export function currentAssignment<T extends AssignmentSpan & { agentId: string }>(
  rows: T[],
  agentId: string,
  today: string,
) {
  return (
    rows.find(
      (row) =>
        row.agentId === agentId &&
        row.startDate <= today &&
        (row.endDate == null || row.endDate >= today),
    ) ?? null
  )
}
