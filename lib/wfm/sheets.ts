import Papa from 'papaparse'
import { analyserHistorique } from '@/lib/forecast/flash/skills'
import { nombre, normaliserJour } from '@/lib/forecast/flash/wizard'
import { shiftIsoDate, todayIso } from '@/lib/people/dates'
import type { HistoryPoint } from '@/lib/wfm/engine'
import { mondayIndex } from '@/lib/wfm/engine'
import type { ParsedSheet } from '@/lib/data-hub/parse-file'

export type PlannedPoint = { date: string; skillId: string; fte: number }

export type HistoryImport = {
  points: HistoryPoint[]
  aht: Record<string, number>
}

export type SampleBundle = {
  skills: { id: string; code: string; name: string; channel: 'voice' | 'backoffice' }[]
  history: HistoryPoint[]
  planned: PlannedPoint[]
  aht: Record<string, number>
}

const DEFAULT_PLAN_SKILL = 'Toutes files'
const DATE_ALIASES = ['periode', 'semaine', 'week', 'date', 'jour', 'day', 'mois']
const SKILL_ALIASES = ['skills', 'skill', 'files', 'file', 'activite', 'queue', 'canal', 'equipe']
const ETP_ALIASES = ['capacitenette', 'capacite', 'effectifs', 'effectif', 'ressources', 'agents', 'etps', 'etp', 'fte', 'cap', 'net']

function headerLabel(header: string) {
  return header
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function matchesAlias(header: string, aliases: string[]) {
  const label = headerLabel(header)
  const compact = label.replace(/ /g, '')
  return aliases.some((alias) => compact === alias || label === alias || label.startsWith(`${alias} `))
}

function findAlias(headers: string[], aliases: string[]) {
  for (const alias of aliases) {
    const found = headers.find((header) => matchesAlias(header, [alias]))
    if (found) return found
  }
  return null
}

function frToIso(date: string) {
  const match = date.match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
  if (!match) return date
  return `${match[3]}-${match[2]}-${match[1]}`
}

export function historyFromSheet(headers: string[], rows: Record<string, string>[]): HistoryImport {
  const series = analyserHistorique(rows)
  if (series.length === 0 || series.every((serie) => serie.lignes.length === 0)) {
    const detected = headers.length > 0 ? headers.join(', ') : 'aucune'
    throw new Error(`Aucune ligne exploitable. Colonnes détectées : ${detected}.`)
  }
  const points: HistoryPoint[] = []
  const aht: Record<string, number> = {}
  for (const serie of series) {
    if (serie.dmtMoyen != null && serie.dmtMoyen > 0) aht[serie.skill] = serie.dmtMoyen
    for (const ligne of serie.lignes) {
      points.push({ date: frToIso(ligne.date), skillId: serie.skill, offered: ligne.volume })
    }
  }
  points.sort((left, right) => left.date.localeCompare(right.date) || left.skillId.localeCompare(right.skillId, 'fr'))
  return { points, aht }
}

function planningDay(value: string) {
  const text = value.trim()
  if (!text) return null
  const monthFirst = text.match(/^(\d{1,2})[/.-](\d{4})$/)
  if (monthFirst) {
    const month = Number(monthFirst[1])
    const year = Number(monthFirst[2])
    if (month >= 1 && month <= 12) return { kind: 'month' as const, year, month }
  }
  const yearMonth = text.match(/^(\d{4})[/.-](\d{1,2})$/)
  if (yearMonth) {
    const year = Number(yearMonth[1])
    const month = Number(yearMonth[2])
    if (month >= 1 && month <= 12) return { kind: 'month' as const, year, month }
  }
  if (/^-?\d+(\.\d+)?$/.test(text)) {
    const serial = Number(text)
    if (!(serial >= 60 && serial < 80000)) return null
  }
  const french = normaliserJour(text)
  if (!french) return null
  const iso = frToIso(french)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null
  return { kind: 'day' as const, iso }
}

function datesOf(value: string) {
  const parsed = planningDay(value)
  if (!parsed) return []
  if (parsed.kind === 'day') return [parsed.iso]
  const count = new Date(Date.UTC(parsed.year, parsed.month, 0)).getUTCDate()
  const month = String(parsed.month).padStart(2, '0')
  return Array.from({ length: count }, (_, index) => `${parsed.year}-${month}-${String(index + 1).padStart(2, '0')}`)
}

function etpValue(value: string) {
  const parsed = nombre(value)
  if (parsed == null || parsed < 0) return null
  return parsed
}

function rememberPoint(target: Map<string, PlannedPoint>, date: string, skill: string, fte: number) {
  const skillId = skill.trim() || DEFAULT_PLAN_SKILL
  target.set(`${skillId}|${date}`, { date, skillId, fte })
}

function longPlan(rows: Record<string, string>[], dateHeader: string, etpHeader: string, skillHeader: string | null) {
  const target = new Map<string, PlannedPoint>()
  for (const row of rows) {
    const fte = etpValue(row[etpHeader] ?? '')
    if (fte == null) continue
    const skill = skillHeader ? row[skillHeader] ?? '' : ''
    for (const date of datesOf(row[dateHeader] ?? '')) rememberPoint(target, date, skill, fte)
  }
  return [...target.values()]
}

function matrixBySkill(headers: string[], rows: Record<string, string>[], skillHeader: string) {
  const target = new Map<string, PlannedPoint>()
  const dateHeaders = headers.filter((header) => header !== skillHeader && datesOf(header).length > 0)
  for (const row of rows) {
    const skill = row[skillHeader] ?? ''
    for (const header of dateHeaders) {
      const fte = etpValue(row[header] ?? '')
      if (fte == null) continue
      for (const date of datesOf(header)) rememberPoint(target, date, skill, fte)
    }
  }
  return [...target.values()]
}

function matrixByDate(headers: string[], rows: Record<string, string>[], dateHeader: string) {
  const target = new Map<string, PlannedPoint>()
  const skillHeaders = headers.filter((header) => header !== dateHeader && datesOf(header).length === 0 && !matchesAlias(header, DATE_ALIASES))
  for (const row of rows) {
    const dates = datesOf(row[dateHeader] ?? '')
    if (dates.length === 0) continue
    for (const header of skillHeaders) {
      const fte = etpValue(row[header] ?? '')
      if (fte == null) continue
      for (const date of dates) rememberPoint(target, date, header, fte)
    }
  }
  return [...target.values()]
}

export function plannedFromSheet(headers: string[], rows: Record<string, string>[]): PlannedPoint[] {
  const dateHeader = findAlias(headers, DATE_ALIASES)
  const etpHeader = findAlias(headers, ETP_ALIASES)
  const skillHeader = findAlias(headers, SKILL_ALIASES)
  const numeric = headers.filter((header) => rows.some((row) => etpValue(row[header] ?? '') != null))
  const measures = numeric.filter((header) => header !== dateHeader && header !== skillHeader)
  let points: PlannedPoint[] = []
  if (dateHeader && etpHeader && (skillHeader != null || measures.length <= 1)) {
    points = longPlan(rows, dateHeader, etpHeader, skillHeader)
  } else if (skillHeader && headers.some((header) => header !== skillHeader && datesOf(header).length > 0)) {
    points = matrixBySkill(headers, rows, skillHeader)
  } else if (dateHeader && rows.some((row) => datesOf(row[dateHeader] ?? '').length > 0)) {
    points = matrixByDate(headers, rows, dateHeader)
  } else if (headers[0] && rows.some((row) => datesOf(row[headers[0]] ?? '').length > 0)) {
    points = matrixByDate(headers, rows, headers[0])
  }
  if (points.length === 0) {
    const detected = headers.length > 0 ? headers.join(', ') : 'aucune'
    throw new Error(`Aucune ligne exploitable. Colonnes détectées : ${detected}.`)
  }
  return points.sort((left, right) => left.date.localeCompare(right.date) || left.skillId.localeCompare(right.skillId, 'fr'))
}

function csvDelimiter(text: string) {
  const line = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? ''
  const ranked = (['\t', ';', ','] as const)
    .map((mark) => ({ mark, count: line.split(mark).length - 1 }))
    .sort((left, right) => right.count - left.count)
  return ranked[0].count > 0 ? ranked[0].mark : ','
}

function sheetFromCsv(text: string, fileName: string): ParsedSheet {
  const parsed = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: 'greedy',
    delimiter: csvDelimiter(text),
    transformHeader: (header) => header.replace(/^\uFEFF/, '').trim(),
    transform: (value) => value.trim(),
  })
  const headers = (parsed.meta.fields ?? []).map((header) => header.trim()).filter(Boolean)
  if (headers.length === 0) throw new Error('Le fichier ne contient pas de ligne d’en-têtes.')
  const rows = parsed.data.filter((row) => headers.some((header) => (row[header] ?? '').trim() !== ''))
  if (rows.length === 0) throw new Error('Le fichier ne contient aucune ligne de données.')
  return { fileName, headers, rows }
}

function cellText(value: unknown) {
  if (value == null) return ''
  if (typeof value === 'number' && Number.isFinite(value)) return Number.isInteger(value) ? String(value) : String(value)
  return String(value).trim()
}

async function sheetFromWorkbook(file: File): Promise<ParsedSheet> {
  const XLSX = await import('xlsx')
  const book = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: false })
  const sheetName = book.SheetNames[0]
  if (!sheetName) throw new Error('Le classeur est vide.')
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[sheetName], {
    header: 1,
    raw: true,
    defval: '',
    blankrows: false,
  })
  const [headerRow, ...body] = matrix
  const headers = (headerRow ?? []).map(cellText).filter(Boolean)
  if (headers.length === 0) throw new Error('Le fichier ne contient pas de ligne d’en-têtes.')
  const rows = body
    .map((line) => {
      const row: Record<string, string> = {}
      headers.forEach((header, index) => {
        row[header] = cellText(line?.[index])
      })
      return row
    })
    .filter((row) => headers.some((header) => row[header] !== ''))
  if (rows.length === 0) throw new Error('Le fichier ne contient aucune ligne de données.')
  return { fileName: file.name, headers, rows }
}

export async function readUpload(file: File) {
  const lower = file.name.toLowerCase()
  if (lower.endsWith('.csv') || file.type.includes('csv') || file.type.startsWith('text/')) {
    return sheetFromCsv(await file.text(), file.name)
  }
  if (!lower.endsWith('.xlsx') && !lower.endsWith('.xls')) {
    throw new Error('Format accepté : CSV, XLS ou XLSX.')
  }
  return sheetFromWorkbook(file)
}

export function sheetsCsvUrl(raw: string) {
  const text = raw.trim()
  let url: URL
  try {
    url = new URL(text)
  } catch {
    throw new Error('Le lien Web est invalide.')
  }
  if (url.hostname !== 'docs.google.com') return text
  if (url.pathname.includes('/pub')) {
    url.searchParams.set('output', 'csv')
    return url.toString()
  }
  const id = url.pathname.match(/\/spreadsheets\/d\/([^/]+)/)?.[1]
  if (!id) return text
  if (url.pathname.includes('/export')) {
    if (!url.searchParams.has('format')) url.searchParams.set('format', 'csv')
    return url.toString()
  }
  const gid = url.searchParams.get('gid') ?? url.hash.match(/gid=(\d+)/)?.[1] ?? '0'
  return `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`
}

export async function readRemoteCsv(url: string) {
  const response = await fetch(sheetsCsvUrl(url))
  if (!response.ok) throw new Error('Le lien CSV est inaccessible.')
  return sheetFromCsv(await response.text(), 'lien.csv')
}

async function downloadWorkbook(filename: string, sheetName: string, rows: (string | number)[][]) {
  const XLSX = await import('xlsx')
  const sheet = XLSX.utils.aoa_to_sheet(rows)
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, sheetName)
  XLSX.writeFile(book, filename)
}

export function downloadHistoryTemplate() {
  return downloadWorkbook('modele_historique_ez_forecast.xlsx', 'Historique', [
    ['Date', 'Volume', 'DMT', 'Skill'],
    ['2026-11-16', 148, 280, 'Support N1'],
    ['2026-11-16', 42, 960, 'Back-Office'],
  ])
}

export function downloadPlannedTemplate() {
  return downloadWorkbook('modele_etp_ez_forecast.xlsx', 'ETP', [
    ['Date', 'Skill', 'ETP'],
    ['2026-11-16', 'Support N1', 9.4],
    ['2026-11-16', 'Back-Office', 3.4],
  ])
}

export function buildSample(today = todayIso()): SampleBundle {
  const skills = [
    { id: 'sample:support', code: 'SUPPORT_N1', name: 'Support N1', channel: 'voice' as const },
    { id: 'sample:facturation', code: 'FACTURATION', name: 'Facturation', channel: 'voice' as const },
    { id: 'sample:onboarding', code: 'ONBOARDING', name: 'Onboarding', channel: 'voice' as const },
    { id: 'sample:back', code: 'BACK_OFFICE', name: 'Back-Office', channel: 'backoffice' as const },
  ]
  const bases = [170, 96, 74, 48]
  const aht = { 'sample:support': 280, 'sample:facturation': 320, 'sample:onboarding': 410, 'sample:back': 960 }
  const plannedLevel = [9.4, 6.2, 4.6, 3.4]
  const history: HistoryPoint[] = []
  const planned: PlannedPoint[] = []
  const start = shiftIsoDate(today, -28)
  for (let offset = 0; offset < 28; offset += 1) {
    const date = shiftIsoDate(start, offset)
    const day = mondayIndex(date)
    const shape = [1.14, 1.06, 1, 1.04, 0.93, 0.3, 0.12][day]
    skills.forEach((skill, index) => {
      const volume = Math.round(bases[index] * shape * (1 + offset * 0.003))
      history.push({ date, skillId: skill.id, offered: volume })
      planned.push({ date, skillId: skill.id, fte: Number((plannedLevel[index] * shape).toFixed(2)) })
    })
  }
  return { skills, history, planned, aht }
}
