import { shiftIsoDate, todayIso } from '@/lib/people/dates'
import type { Json } from '@/types/database'

const DEMO_SKILLS = [
  { code: 'SUPPORT_N1', base: 170, dmt: 280 },
  { code: 'CHAT_VIP', base: 96, dmt: 320 },
  { code: 'MAIL_RECLA', base: 74, dmt: 410 },
  { code: 'BACK_OFFICE', base: 48, dmt: 960 },
] as const

/** Historique multi-files prêt pour l’ingest queue_daily (28 jours). */
export function buildDemoQueueRows(today = todayIso()): Json {
  const start = shiftIsoDate(today, -28)
  const rows: Record<string, unknown>[] = []
  for (let offset = 0; offset < 28; offset += 1) {
    const date = shiftIsoDate(start, offset)
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay()
    const shape = [0.3, 1.14, 1.06, 1, 1.04, 0.93, 0.12][weekday]
    for (const skill of DEMO_SKILLS) {
      const offered = Math.round(skill.base * shape * (1 + offset * 0.003))
      rows.push({
        skill_code: skill.code,
        date,
        offered_count: offered,
        handled_count: Math.max(0, offered - Math.round(offered * 0.07)),
        abandoned_count: Math.round(offered * 0.07),
        custom_metrics: { dmt_sec: skill.dmt },
      })
    }
  }
  return rows as Json
}

export function demoTemplateRows(): { Date: string; Volume: number; DMT: number; Skill: string }[] {
  const day = shiftIsoDate(todayIso(), -1)
  return [
    { Date: day, Volume: 184, DMT: 280, Skill: 'SUPPORT_N1' },
    { Date: day, Volume: 96, DMT: 320, Skill: 'CHAT_VIP' },
  ]
}

export async function downloadOnboardingTemplate() {
  const XLSX = await import('xlsx')
  const rows = demoTemplateRows()
  const sheet = XLSX.utils.json_to_sheet(rows)
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, 'Historique')
  XLSX.writeFile(book, 'Modele_Historique_EZ_Suite.xlsx')
}

export type HistoryColumnRole = 'date' | 'volume' | 'dmt' | 'skill' | 'ignore'

const ROLE_ALIASES: Record<Exclude<HistoryColumnRole, 'ignore'>, string[]> = {
  date: ['date', 'jour', 'day', 'periode'],
  volume: ['volume', 'offered', 'offerts', 'appel', 'contact', 'ticket'],
  dmt: ['dmt', 'aht', 'duree', 'tempsmoyen'],
  skill: ['skill', 'file', 'competence', 'activite', 'queue'],
}

function compactHeader(header: string) {
  return header
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
}

export function guessColumnRoles(headers: string[]): Record<string, HistoryColumnRole> {
  const mapping: Record<string, HistoryColumnRole> = {}
  const used = new Set<HistoryColumnRole>()
  for (const header of headers) {
    const compact = compactHeader(header)
    let role: HistoryColumnRole = 'ignore'
    for (const [candidate, aliases] of Object.entries(ROLE_ALIASES) as [Exclude<HistoryColumnRole, 'ignore'>, string[]][]) {
      if (used.has(candidate)) continue
      if (aliases.some((alias) => compact === alias || compact.includes(alias))) {
        role = candidate
        used.add(candidate)
        break
      }
    }
    mapping[header] = role
  }
  return mapping
}
