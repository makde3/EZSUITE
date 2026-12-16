export type FrenchHoliday = { date: string; name: string; pentecost: boolean }

function iso(date: Date) {
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function addDays(date: Date, days: number) {
  const copy = new Date(date.getTime())
  copy.setUTCDate(copy.getUTCDate() + days)
  return copy
}

/** Dimanche de Pâques, calendrier grégorien. */
export function easterSunday(year: number) {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return new Date(Date.UTC(year, month - 1, day))
}

export function frenchHolidays(year: number): FrenchHoliday[] {
  const easter = easterSunday(year)
  const fixed = (month: number, day: number, name: string): FrenchHoliday => ({
    date: iso(new Date(Date.UTC(year, month - 1, day))),
    name,
    pentecost: false,
  })
  return [
    fixed(1, 1, "Jour de l'an"),
    { date: iso(addDays(easter, 1)), name: 'Lundi de Pâques', pentecost: false },
    fixed(5, 1, '1er mai'),
    fixed(5, 8, '8 mai'),
    { date: iso(addDays(easter, 39)), name: 'Ascension', pentecost: false },
    { date: iso(addDays(easter, 50)), name: 'Lundi de Pentecôte', pentecost: true },
    fixed(7, 14, '14 juillet'),
    fixed(8, 15, 'Assomption'),
    fixed(11, 1, 'Toussaint'),
    fixed(11, 11, '11 novembre'),
    fixed(12, 25, 'Noël'),
  ]
}

const cache = new Map<number, Map<string, FrenchHoliday>>()

export function frenchHolidayOn(isoDate: string) {
  const year = Number(isoDate.slice(0, 4))
  if (!Number.isFinite(year)) return null
  let index = cache.get(year)
  if (!index) {
    index = new Map(frenchHolidays(year).map((holiday) => [holiday.date, holiday]))
    cache.set(year, index)
  }
  return index.get(isoDate) ?? null
}

export function closedByDefault(holiday: FrenchHoliday, plannedFte: number | null) {
  if (plannedFte != null && Number.isFinite(plannedFte)) return plannedFte <= 0
  return !holiday.pentecost
}
