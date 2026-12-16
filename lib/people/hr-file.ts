import { parseWorkbook } from '@/lib/data-hub/parse-file'

export type HrRow = {
  line: number
  code: string
  name: string
  email: string | null
  hours: number
  teamName: string | null
}

export type HrIssue = {
  line: number
  message: string
}

const HEADER_ALIASES: Record<string, 'code' | 'name' | 'email' | 'hours' | 'team'> = {
  matricule: 'code',
  employee_code: 'code',
  code: 'code',
  nom: 'name',
  full_name: 'name',
  nom_agent: 'name',
  email: 'email',
  mail: 'email',
  contrat_heures: 'hours',
  heures: 'hours',
  weekly_contract_hours: 'hours',
  equipe: 'team',
  team: 'team',
}

function normalizeHeader(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

export function parseHours(value: string, fallback = 35) {
  const trimmed = value.trim().replace(',', '.')
  if (!trimmed) return fallback
  const parsed = Number(trimmed)
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 80) return null
  return Math.round(parsed * 100) / 100
}

export function parseEmail(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return null
  if (
    trimmed.length < 3 ||
    trimmed.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)
  ) {
    return undefined
  }
  return trimmed
}

export async function readHrFile(file: File) {
  const sheet = await parseWorkbook(file)
  const columns = new Map<(typeof HEADER_ALIASES)[string], string>()
  for (const header of sheet.headers) {
    const key = HEADER_ALIASES[normalizeHeader(header)]
    if (key && !columns.has(key)) columns.set(key, header)
  }
  if (!columns.get('code') || !columns.get('name')) {
    throw new Error('Le fichier doit contenir les colonnes matricule et nom.')
  }

  const rows: HrRow[] = []
  const issues: HrIssue[] = []
  const seen = new Set<string>()

  sheet.rows.forEach((row, index) => {
    const line = index + 2
    const code = (row[columns.get('code') ?? ''] ?? '').trim()
    const name = (row[columns.get('name') ?? ''] ?? '').trim()
    const emailRaw = columns.get('email') ? (row[columns.get('email') ?? ''] ?? '') : ''
    const hoursRaw = columns.get('hours') ? (row[columns.get('hours') ?? ''] ?? '') : ''
    const teamRaw = columns.get('team') ? (row[columns.get('team') ?? ''] ?? '').trim() : ''

    if (!code && !name && !emailRaw && !hoursRaw && !teamRaw) return
    if (!code || code.length > 64) {
      issues.push({ line, message: 'Matricule manquant ou trop long.' })
      return
    }
    if (!name || name.length > 200) {
      issues.push({ line, message: 'Nom manquant ou trop long.' })
      return
    }
    const email = parseEmail(emailRaw)
    if (email === undefined) {
      issues.push({ line, message: 'E-mail invalide.' })
      return
    }
    const hours = parseHours(hoursRaw)
    if (hours == null) {
      issues.push({ line, message: 'Contrat hebdomadaire invalide (supérieur à 0 h, 80 h maximum).' })
      return
    }
    const key = code.toLocaleLowerCase('fr')
    if (seen.has(key)) {
      issues.push({ line, message: `Matricule ${code} en double dans le fichier.` })
      return
    }
    seen.add(key)
    rows.push({
      line,
      code,
      name,
      email,
      hours,
      teamName: teamRaw || null,
    })
  })

  if (rows.length === 0 && issues.length === 0) {
    throw new Error('Le fichier ne contient aucune ligne exploitable.')
  }
  if (rows.length > 5000) {
    throw new Error('Le fichier dépasse 5 000 lignes.')
  }

  return { fileName: sheet.fileName, rows, issues }
}
