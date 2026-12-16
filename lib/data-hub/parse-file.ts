import Papa from 'papaparse'
import type { ImportGrain } from '@/types/database'

export type ParsedSheet = {
  fileName: string
  headers: string[]
  rows: Record<string, string>[]
}

const EXAMPLE_AGENT_CSV = `matricule,nom,competence,date,traites,temps_logge,temps_dispo,temps_aux
E100,Amina Diallo,SAV-VOIX,2026-03-02,40,25200,3600,1800
E100,Amina Diallo,SAV-CHAT,2026-03-02,12,25200,3600,1800
E200,Louis Bernard,SAV-VOIX,2026-03-02,28,21600,4200,900
E300,Inconnu,SAV-VOIX,2026-02-31,4,1000,0,0
E400,Nora Petit,SAV-VOIX,2026-03-02,-3,1000,0,0
`

const EXAMPLE_QUEUE_CSV = `competence,date,offerts,traites,abandons,sla,attente,backlog
SAV-VOIX,2026-03-02,80,62,8,55,2400,14
SAV-CHAT,2026-03-02,30,28,1,26,900,4
SAV-VOIX,2026-13-01,10,10,0,10,0,0
`

export function parseCsv(text: string, fileName: string): ParsedSheet {
  const result = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (header) => header.replace(/^\uFEFF/, '').trim(),
    transform: (value) => value.trim(),
  })

  const headers = (result.meta.fields ?? []).map((header) => header.trim()).filter(Boolean)
  if (headers.length === 0) {
    throw new Error('Le fichier ne contient pas de ligne d’en-têtes.')
  }

  const rows = result.data.filter((row) =>
    headers.some((header) => (row[header] ?? '').trim() !== ''),
  )

  if (rows.length === 0) {
    throw new Error('Le fichier ne contient aucune ligne de données.')
  }

  return { fileName, headers, rows }
}

export function exampleSheet(grain: ImportGrain): ParsedSheet {
  if (grain === 'queue_daily') {
    return parseCsv(EXAMPLE_QUEUE_CSV, 'exemple-files.csv')
  }
  return parseCsv(EXAMPLE_AGENT_CSV, 'exemple-agents.csv')
}

function cellToString(value: unknown) {
  if (value == null) return ''
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const year = value.getFullYear()
    const month = String(value.getMonth() + 1).padStart(2, '0')
    const day = String(value.getDate()).padStart(2, '0')
    return `${year}-${month}-${day}`
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Number.isInteger(value) ? String(value) : String(value)
  }
  return String(value).trim()
}

export async function parseWorkbook(file: File): Promise<ParsedSheet> {
  const lower = file.name.toLowerCase()
  if (lower.endsWith('.csv') || file.type.includes('csv') || file.type.startsWith('text/')) {
    return parseCsv(await file.text(), file.name)
  }

  if (!lower.endsWith('.xlsx') && !lower.endsWith('.xls')) {
    throw new Error('Format accepté : CSV, XLS ou XLSX.')
  }

  const XLSX = await import('xlsx')
  const book = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true })
  const sheetName = book.SheetNames[0]
  if (!sheetName) throw new Error('Le classeur est vide.')

  const matrix = XLSX.utils.sheet_to_json<(string | number | Date | null)[]>(book.Sheets[sheetName], {
    header: 1,
    raw: true,
    defval: '',
    blankrows: false,
  })

  const [headerRow, ...body] = matrix
  const headers = (headerRow ?? []).map(cellToString).filter(Boolean)
  if (headers.length === 0) throw new Error('Le fichier ne contient pas de ligne d’en-têtes.')

  const rows = body
    .map((line) => {
      const row: Record<string, string> = {}
      headers.forEach((header, index) => {
        row[header] = cellToString(line?.[index])
      })
      return row
    })
    .filter((row) => headers.some((header) => row[header] !== ''))

  if (rows.length === 0) throw new Error('Le fichier ne contient aucune ligne de données.')
  return { fileName: file.name, headers, rows }
}
