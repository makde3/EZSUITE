'use client'

import { useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Download, Sparkles, Upload } from 'lucide-react'
import type { HubAccess } from '@/components/data-hub/access'
import { useOnboardingOptional } from '@/components/onboarding/context'
import { MILESTONE_META } from '@/lib/onboarding/types'
import {
  buildDemoQueueRows,
  downloadOnboardingTemplate,
  guessColumnRoles,
  type HistoryColumnRole,
} from '@/lib/onboarding/demo-history'
import { createMissingSkills } from '@/lib/data-hub/skills'
import { submitIngest } from '@/lib/data-hub/ingest'
import { parseWorkbook, type ParsedSheet } from '@/lib/data-hub/parse-file'
import { normaliserJour, nombre } from '@/lib/forecast/flash/wizard'
import type { Json } from '@/types/database'

const ROLE_OPTIONS: { id: HistoryColumnRole; label: string }[] = [
  { id: 'date', label: 'Date' },
  { id: 'volume', label: 'Volume' },
  { id: 'dmt', label: 'DMT' },
  { id: 'skill', label: 'Skill / File' },
  { id: 'ignore', label: 'Ignorer' },
]

function frToIso(value: string) {
  const fr = normaliserJour(value)
  if (!fr) return null
  const [day, month, year] = fr.split('/')
  return `${year}-${month}-${day}`
}

function mapRows(sheet: ParsedSheet, roles: Record<string, HistoryColumnRole>) {
  const dateCol = Object.entries(roles).find(([, role]) => role === 'date')?.[0]
  const volumeCol = Object.entries(roles).find(([, role]) => role === 'volume')?.[0]
  const dmtCol = Object.entries(roles).find(([, role]) => role === 'dmt')?.[0]
  const skillCol = Object.entries(roles).find(([, role]) => role === 'skill')?.[0]
  if (!dateCol || !volumeCol) throw new Error('Assignez au moins les colonnes Date et Volume.')

  const rows: Record<string, unknown>[] = []
  const skills = new Set<string>()
  const dates = new Set<string>()
  for (const row of sheet.rows) {
    const date = frToIso(String(row[dateCol] ?? ''))
    const volume = nombre(row[volumeCol])
    if (!date || volume == null || volume < 0) continue
    const skill = skillCol ? String(row[skillCol] ?? '').trim() || 'Général' : 'Général'
    const dmt = dmtCol ? nombre(row[dmtCol]) : null
    skills.add(skill)
    dates.add(date)
    rows.push({
      skill_code: skill.slice(0, 64),
      date,
      offered_count: Math.round(volume),
      custom_metrics: dmt != null && dmt > 0 ? { dmt_sec: Math.round(dmt) } : undefined,
    })
  }
  if (rows.length === 0) throw new Error('Aucune ligne exploitable après mapping.')
  return { rows: rows as Json, skills: [...skills], days: dates.size }
}

export function DataHubAssistant({
  access,
  forceOpen = false,
}: {
  access: HubAccess
  forceOpen?: boolean
}) {
  const onboarding = useOnboardingOptional()
  const router = useRouter()
  const fileRef = useRef<HTMLInputElement>(null)
  const [phase, setPhase] = useState<1 | 2 | 3>(1)
  const [sheet, setSheet] = useState<ParsedSheet | null>(null)
  const [roles, setRoles] = useState<Record<string, HistoryColumnRole>>({})
  const [summary, setSummary] = useState<{ days: number; skills: string[]; rows: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const show =
    forceOpen ||
    Boolean(
      onboarding?.ready &&
        onboarding.progress.guide_visible &&
        !onboarding.progress.data_hub_imported &&
        (onboarding.hubEmpty || onboarding.current === 'data_hub_imported'),
    )

  const preview = useMemo(() => (sheet ? sheet.rows.slice(0, 5) : []), [sheet])

  if (!show) return null

  async function ensureSkills(codes: string[]) {
    if (!access.supabase || !access.organizationId || codes.length === 0) return
    const missing = codes
      .filter((code) => !access.skillCodes.includes(code))
      .map((code) => ({
        code,
        channel: code.toUpperCase().includes('BACK') ? ('backoffice' as const) : ('voice' as const),
      }))
    if (missing.length === 0) return
    await createMissingSkills(access.supabase, access.organizationId, missing)
    access.onCatalogChanged()
  }

  async function commitRows(rows: Json, fileName: string, meta: { days: number; skills: string[] }) {
    if (!access.supabase || !access.organizationId) {
      throw new Error('Supabase n’est pas configuré : l’écriture Data Hub est indisponible.')
    }
    if (!access.canWrite) throw new Error('Rôle lecteur : import impossible.')
    await ensureSkills(meta.skills)
    await submitIngest(access.supabase, {
      organizationId: access.organizationId,
      grain: 'queue_daily',
      rows,
      deduplicateStateTimes: true,
      sourceType: 'csv',
      fileName,
    })
    access.onImported()
    access.onCatalogChanged()
    setSummary({ ...meta, rows: Array.isArray(rows) ? rows.length : 0 })
    setPhase(3)
    setNotice('Historique enregistré dans le Data Hub.')
  }

  async function onPickFile(file: File | null) {
    if (!file) return
    setError(null)
    setBusy(true)
    try {
      const parsed = await parseWorkbook(file)
      setSheet(parsed)
      setRoles(guessColumnRoles(parsed.headers))
      setPhase(2)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Fichier illisible.')
    } finally {
      setBusy(false)
    }
  }

  async function onDemo() {
    setError(null)
    setBusy(true)
    try {
      const rows = buildDemoQueueRows()
      const skills = ['SUPPORT_N1', 'CHAT_VIP', 'MAIL_RECLA', 'BACK_OFFICE']
      await commitRows(rows, 'demo-onboarding.csv', { days: 28, skills })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Import démo impossible.')
    } finally {
      setBusy(false)
    }
  }

  async function onValidateMapping() {
    if (!sheet) return
    setError(null)
    setBusy(true)
    try {
      const mapped = mapRows(sheet, roles)
      await commitRows(mapped.rows, sheet.fileName, { days: mapped.days, skills: mapped.skills })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Validation impossible.')
    } finally {
      setBusy(false)
    }
  }

  function finish() {
    onboarding?.completeMilestone('data_hub_imported')
    router.push(MILESTONE_META.people_configured.href)
  }

  return (
    <section className="mb-6 rounded-2xl border border-[#F4C430]/60 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Assistant d’import</p>
          <h2 className="mt-1 text-lg font-bold text-[#0F2D46]">Premier historique volumes</h2>
          <p className="mt-1 text-sm text-slate-600">
            Temps {phase}/3 — chargez un fichier, vérifiez le mapping, puis passez à People.
          </p>
        </div>
        <span className="rounded-full bg-[#FFF9E8] px-3 py-1 text-xs font-semibold text-[#0F2D46]">Étape 1/4</span>
      </div>

      {error ? <p className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
      {notice ? <p className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{notice}</p> : null}

      {phase === 1 ? (
        <div className="mt-5 grid gap-3 md:grid-cols-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
            className="rounded-2xl border border-[#E2E0D8] bg-[#F7F6F1] p-4 text-left hover:border-[#F4C430] disabled:opacity-50"
          >
            <Upload className="h-5 w-5 text-[#0F2D46]" />
            <p className="mt-3 font-semibold text-[#0F2D46]">Importer mon fichier (.xlsx / .csv)</p>
            <p className="mt-1 text-sm text-slate-500">Colonnes Date, Volume, DMT, Skill.</p>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void downloadOnboardingTemplate()}
            className="rounded-2xl border border-[#E2E0D8] bg-[#F7F6F1] p-4 text-left hover:border-[#F4C430] disabled:opacity-50"
          >
            <Download className="h-5 w-5 text-[#0F2D46]" />
            <p className="mt-3 font-semibold text-[#0F2D46]">Télécharger le modèle Excel</p>
            <p className="mt-1 text-sm text-slate-500">Prêt à remplir avec 2 lignes d’exemple.</p>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onDemo()}
            className="rounded-2xl border border-[#F4C430] bg-[#FFF9E8] p-4 text-left hover:brightness-95 disabled:opacity-50"
          >
            <Sparkles className="h-5 w-5 text-[#0F2D46]" />
            <p className="mt-3 font-semibold text-[#0F2D46]">Charger le jeu de données démo</p>
            <p className="mt-1 text-sm text-slate-500">28 jours · 4 files pour tester toute la suite.</p>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="hidden"
            onChange={(event) => void onPickFile(event.target.files?.[0] ?? null)}
          />
        </div>
      ) : null}

      {phase === 2 && sheet ? (
        <div className="mt-5 grid gap-4">
          <p className="text-sm text-[#0F2D46]">
            Vérifiez la reconnaissance des colonnes. Réassignez si un en-tête est atypique.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {sheet.headers.map((header) => (
              <label key={header} className="grid gap-1 text-xs font-semibold text-slate-500">
                Colonne « {header} »
                <select
                  value={roles[header] ?? 'ignore'}
                  onChange={(event) =>
                    setRoles((current) => ({ ...current, [header]: event.target.value as HistoryColumnRole }))
                  }
                  className="h-10 rounded-xl border border-[#E2E0D8] bg-white px-3 text-sm font-medium text-[#0F2D46]"
                >
                  {ROLE_OPTIONS.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <div className="overflow-x-auto rounded-xl border border-[#E2E0D8]">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-[#F7F6F1] text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  {sheet.headers.map((header) => (
                    <th key={header} className="px-3 py-2">
                      {header}
                      <span className="mt-0.5 block font-normal normal-case text-[#0F2D46]">
                        → {ROLE_OPTIONS.find((item) => item.id === roles[header])?.label ?? 'Ignorer'}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.map((row, index) => (
                  <tr key={index} className="border-t border-[#E2E0D8]">
                    {sheet.headers.map((header) => (
                      <td key={header} className="px-3 py-2 text-[#0F2D46]">
                        {row[header]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void onValidateMapping()}
              className="rounded-xl bg-[#F4C430] px-4 py-2 text-sm font-semibold text-[#0F2D46] disabled:opacity-50"
            >
              Valider et importer
            </button>
            <button type="button" onClick={() => setPhase(1)} className="rounded-xl border border-[#E2E0D8] px-4 py-2 text-sm font-semibold text-[#0F2D46]">
              Revenir
            </button>
          </div>
        </div>
      ) : null}

      {phase === 3 && summary ? (
        <div className="mt-5 grid gap-3">
          <div className="rounded-xl border border-[#E2E0D8] bg-[#F7F6F1] px-4 py-3 text-sm text-[#0F2D46]">
            <p>
              <span className="font-semibold">{summary.rows}</span> lignes ·{' '}
              <span className="font-semibold">{summary.days}</span> jours ·{' '}
              <span className="font-semibold">{summary.skills.length}</span> files ({summary.skills.join(', ')})
            </p>
          </div>
          <button
            type="button"
            onClick={finish}
            className="w-fit rounded-xl bg-[#F4C430] px-4 py-2.5 text-sm font-semibold text-[#0F2D46] hover:brightness-95"
          >
            Parfait, passer à l’étape suivante →
          </button>
        </div>
      ) : null}
    </section>
  )
}
