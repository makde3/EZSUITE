import type { ImportGrain } from '@/types/database'
import { fieldsFor, isIsoDate } from '@/lib/data-hub/fields'

export type IngestRow = Record<string, string | number>

export type DryIssue = {
  line: number
  message: string
}

export type DryRunResult = {
  validRows: IngestRow[]
  issues: DryIssue[]
  issueCount: number
  ignoredCount: number
  newAgentCodes: string[]
  missingSkillCodes: string[]
  mergedGrains: number
  stateTimeGroups: number
  blockedReason: string | null
}

const ROW_LIMIT = 10000

function readCell(row: Record<string, string>, mapping: Record<string, string>, key: string) {
  const header = mapping[key]
  if (!header) return ''
  return (row[header] ?? '').trim()
}

function parseMeasure(raw: string, kind: 'int' | 'decimal') {
  const trimmed = raw.trim().replace(/\s/g, '').replace(',', '.')
  if (trimmed === '') return { ok: true as const, empty: true, value: 0 }
  if (trimmed.startsWith('-')) {
    return { ok: false as const, message: 'valeur négative' }
  }
  const pattern = kind === 'int' ? /^\d+$/ : /^\d+(\.\d+)?$/
  if (!pattern.test(trimmed)) {
    return { ok: false as const, message: 'valeur non numérique' }
  }
  return { ok: true as const, empty: false, value: Number(trimmed) }
}

export function dryRun(input: {
  grain: ImportGrain
  rows: Record<string, string>[]
  mapping: Record<string, string>
  knownAgentCodes: Set<string>
  knownSkillCodes: Set<string>
}): DryRunResult {
  const fields = fieldsFor(input.grain)
  const missingRequired = fields.filter((field) => field.required && !input.mapping[field.key])

  if (missingRequired.length > 0) {
    return emptyResult(
      `Associez ${missingRequired.map((field) => field.label.toLowerCase()).join(', ')}.`,
    )
  }

  const validRows: IngestRow[] = []
  const issues: DryIssue[] = []
  let ignoredCount = 0

  input.rows.forEach((row, index) => {
    const line = index + 2
    const payload: IngestRow = {}

    for (const field of fields) {
      const raw = readCell(row, input.mapping, field.key)
      if (field.kind === 'text' || field.kind === 'date') {
        if (field.required && raw === '') {
          issues.push({ line, message: `${field.label} manquant` })
          ignoredCount += 1
          return
        }
        if (raw === '') continue
        if (field.kind === 'date' && !isIsoDate(raw)) {
          issues.push({ line, message: 'date invalide' })
          ignoredCount += 1
          return
        }
        if (field.kind === 'text' && raw.length > (field.key === 'full_name' ? 200 : 64)) {
          issues.push({ line, message: `${field.label} trop long` })
          ignoredCount += 1
          return
        }
        payload[field.key] = raw
        continue
      }

      if (raw === '') continue
      const parsed = parseMeasure(raw, field.kind)
      if (!parsed.ok) {
        issues.push({ line, message: `${field.label} : ${parsed.message}` })
        ignoredCount += 1
        return
      }
      if (!parsed.empty) payload[field.key] = parsed.value
    }

    validRows.push(payload)
  })

  const skillCodes = new Set<string>()
  const agentCodes = new Set<string>()
  const grains = new Map<string, number>()
  const skillsByAgentDay = new Map<string, Set<string>>()

  for (const row of validRows) {
    const skill = String(row.skill_code)
    const date = String(row.date)
    skillCodes.add(skill)
    const grainKey =
      input.grain === 'agent_daily'
        ? `${date}|${row.employee_code}|${skill}`
        : `${date}|${skill}`
    grains.set(grainKey, (grains.get(grainKey) ?? 0) + 1)

    if (input.grain === 'agent_daily') {
      const employee = String(row.employee_code)
      agentCodes.add(employee)
      const groupKey = `${date}|${employee}`
      const skills = skillsByAgentDay.get(groupKey) ?? new Set<string>()
      skills.add(skill)
      skillsByAgentDay.set(groupKey, skills)
    }
  }

  let blockedReason: string | null = null
  if (validRows.length === 0) blockedReason = 'Aucune ligne valide à écrire.'
  if (validRows.length > ROW_LIMIT) {
    blockedReason = 'Le lot dépasse 10 000 lignes. Découpez le fichier.'
  }

  return {
    validRows,
    issues: issues.slice(0, 8),
    issueCount: issues.length,
    ignoredCount,
    newAgentCodes: [...agentCodes].filter((code) => !input.knownAgentCodes.has(code)).sort(),
    missingSkillCodes: [...skillCodes].filter((code) => !input.knownSkillCodes.has(code)).sort(),
    mergedGrains: [...grains.values()].filter((count) => count > 1).length,
    stateTimeGroups: [...skillsByAgentDay.values()].filter((skills) => skills.size > 1).length,
    blockedReason,
  }
}

function emptyResult(blockedReason: string): DryRunResult {
  return {
    validRows: [],
    issues: [],
    issueCount: 0,
    ignoredCount: 0,
    newAgentCodes: [],
    missingSkillCodes: [],
    mergedGrains: 0,
    stateTimeGroups: 0,
    blockedReason,
  }
}
