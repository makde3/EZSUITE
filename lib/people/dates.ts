export function todayIso(now = new Date()) {
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function shiftIsoDate(iso: string, days: number) {
  const [year, month, day] = iso.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

export function isWeekend(iso: string) {
  const [year, month, day] = iso.split('-').map(Number)
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  return weekday === 0 || weekday === 6
}

export function eachIsoDate(start: string, end: string, skipWeekends: boolean) {
  const dates: string[] = []
  let cursor = start
  while (cursor <= end) {
    if (!skipWeekends || !isWeekend(cursor)) dates.push(cursor)
    cursor = shiftIsoDate(cursor, 1)
    if (dates.length > 366) break
  }
  return dates
}

export function formatIsoFr(iso: string) {
  const [year, month, day] = iso.split('-').map(Number)
  return new Intl.DateTimeFormat('fr-FR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)))
}

export function startOfWeek(iso: string) {
  const [year, month, day] = iso.split('-').map(Number)
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  const delta = weekday === 0 ? -6 : 1 - weekday
  return shiftIsoDate(iso, delta)
}

export function endOfWeek(iso: string) {
  return shiftIsoDate(startOfWeek(iso), 6)
}

export function startOfMonth(iso: string) {
  return `${iso.slice(0, 8)}01`
}

export function endOfMonth(iso: string) {
  const [year, month] = iso.split('-').map(Number)
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return `${iso.slice(0, 8)}${String(last).padStart(2, '0')}`
}

export function seniorityLabel(entry: string | null, today: string) {
  if (!entry || entry > today) return '—'
  const [startYear, startMonth, startDay] = entry.split('-').map(Number)
  const [endYear, endMonth, endDay] = today.split('-').map(Number)
  let months = (endYear - startYear) * 12 + (endMonth - startMonth)
  if (endDay < startDay) months -= 1
  if (months < 1) return 'Moins d’un mois'
  const years = Math.floor(months / 12)
  const rest = months % 12
  if (years === 0) return `${rest} mois`
  if (rest === 0) return years > 1 ? `${years} ans` : '1 an'
  return `${years > 1 ? `${years} ans` : '1 an'} ${rest} mois`
}

export function currentYear(now = new Date()) {
  return now.getFullYear()
}
