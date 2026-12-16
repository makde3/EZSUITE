'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Upload } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import type { HubAccess } from '@/components/data-hub/access'
import { dryRun } from '@/lib/data-hub/dry-run'
import { autoMap, fieldsFor, GRAIN_OPTIONS } from '@/lib/data-hub/fields'
import { submitIngest, type IngestReport } from '@/lib/data-hub/ingest'
import { exampleSheet, parseWorkbook, type ParsedSheet } from '@/lib/data-hub/parse-file'
import { ACTIVITY_CHANNELS, createMissingSkills } from '@/lib/data-hub/skills'
import type { ActivityChannel, ImportGrain, ImportMappingTemplate, Json } from '@/types/database'

const STEPS = ['Source & grain', 'Mapping', 'Contrôle', 'Bilan']

function asMapping(value: ImportMappingTemplate['mapping_json']) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const mapping: Record<string, string> = {}
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string') mapping[key] = item
  }
  return mapping
}

export function FileImport({ access }: { access: HubAccess }) {
  const [step, setStep] = useState(0)
  const [grain, setGrain] = useState<ImportGrain>('agent_daily')
  const [deduplicate, setDeduplicate] = useState(true)
  const [sheet, setSheet] = useState<ParsedSheet | null>(null)
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const [templates, setTemplates] = useState<ImportMappingTemplate[]>([])
  const [templateId, setTemplateId] = useState('')
  const [templateName, setTemplateName] = useState('')
  const [acceptedCodes, setAcceptedCodes] = useState<string[]>([])
  const [skillChannels, setSkillChannels] = useState<Record<string, ActivityChannel>>({})
  const [report, setReport] = useState<IngestReport | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    if (!access.supabase || !access.organizationId) {
      setTemplates([])
      return
    }

    let cancelled = false
    access.supabase
      .from('import_mapping_templates')
      .select('id, name, grain, mapping_json, deduplicate_state_times, organization_id, created_at')
      .eq('organization_id', access.organizationId)
      .order('name')
      .then(({ data }) => {
        if (!cancelled) setTemplates(data ?? [])
      })

    return () => {
      cancelled = true
    }
  }, [access.supabase, access.organizationId, notice])

  const knownSkills = useMemo(
    () => new Set([...access.skillCodes, ...acceptedCodes]),
    [access.skillCodes, acceptedCodes],
  )
  const knownAgents = useMemo(() => new Set(access.agentCodes), [access.agentCodes])

  const result = useMemo(() => {
    if (!sheet) return null
    return dryRun({
      grain,
      rows: sheet.rows,
      mapping,
      knownAgentCodes: knownAgents,
      knownSkillCodes: knownSkills,
    })
  }, [sheet, grain, mapping, knownAgents, knownSkills])

  const missingKey = result?.missingSkillCodes.join('|') ?? ''

  useEffect(() => {
    if (!missingKey) return
    setSkillChannels((current) => {
      const next = { ...current }
      for (const code of missingKey.split('|')) {
        if (!next[code]) next[code] = 'voice'
      }
      return next
    })
  }, [missingKey])

  function applySheet(nextSheet: ParsedSheet, nextGrain = grain) {
    const template = templates.find((item) => item.id === templateId)
    const auto = autoMap(nextSheet.headers, nextGrain)
    const overlay = template && template.grain === nextGrain ? asMapping(template.mapping_json) : {}
    const nextMapping = { ...auto }
    for (const [key, header] of Object.entries(overlay)) {
      if (nextSheet.headers.includes(header)) nextMapping[key] = header
    }
    setSheet(nextSheet)
    setMapping(nextMapping)
    setReport(null)
    setError(null)
    setStep(1)
  }

  async function acceptFile(file: File) {
    setError(null)
    try {
      applySheet(await parseWorkbook(file))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Fichier illisible.')
    }
  }

  function importAnother() {
    setStep(0)
    setSheet(null)
    setMapping({})
    setReport(null)
    setError(null)
    setNotice(null)
    setAcceptedCodes([])
    setSkillChannels({})
  }

  function chooseGrain(next: ImportGrain) {
    setGrain(next)
    setReport(null)
    if (sheet) setMapping(autoMap(sheet.headers, next))
  }

  function chooseTemplate(id: string) {
    setTemplateId(id)
    const template = templates.find((item) => item.id === id)
    if (!template) return
    setGrain(template.grain)
    setDeduplicate(template.deduplicate_state_times)
    setReport(null)
    if (!sheet) return
    const overlay = asMapping(template.mapping_json)
    const nextMapping = autoMap(sheet.headers, template.grain)
    for (const [key, header] of Object.entries(overlay)) {
      if (sheet.headers.includes(header)) nextMapping[key] = header
    }
    setMapping(nextMapping)
  }

  async function saveTemplate() {
    const name = templateName.trim()
    if (!access.supabase || !access.organizationId || !access.canWrite || !name) return
    setBusy(true)
    setError(null)
    const { error: saveError } = await access.supabase.from('import_mapping_templates').upsert(
      {
        organization_id: access.organizationId,
        name,
        grain,
        mapping_json: mapping as Json,
        deduplicate_state_times: deduplicate,
      },
      { onConflict: 'organization_id,name' },
    )
    setBusy(false)
    if (saveError) {
      setError(saveError.message)
      return
    }
    setNotice(`Modèle « ${name} » enregistré.`)
    setTemplateName('')
  }

  async function createSkills() {
    if (!result || result.missingSkillCodes.length === 0) return
    const items = result.missingSkillCodes.map((code) => ({
      code,
      channel: skillChannels[code] ?? 'voice',
    }))

    if (!access.supabase || !access.organizationId || !access.canWrite) {
      setAcceptedCodes((current) => [...new Set([...current, ...items.map((item) => item.code)])])
      setNotice('Compétences acceptées pour ce contrôle. Elles ne sont pas enregistrées sans session d’écriture.')
      return
    }

    setBusy(true)
    setError(null)
    try {
      await createMissingSkills(access.supabase, access.organizationId, items)
      setAcceptedCodes((current) => [...new Set([...current, ...items.map((item) => item.code)])])
      access.onCatalogChanged()
      setNotice(
        items.length > 1
          ? `${items.length} compétences créées.`
          : `Compétence ${items[0]?.code} créée.`,
      )
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Création impossible.')
    } finally {
      setBusy(false)
    }
  }

  async function writeBatch() {
    if (!access.supabase || !access.organizationId || !access.canWrite || !sheet || !result) return
    setBusy(true)
    setError(null)
    try {
      const nextReport = await submitIngest(access.supabase, {
        organizationId: access.organizationId,
        grain,
        rows: result.validRows as Json,
        deduplicateStateTimes: grain === 'agent_daily' ? deduplicate : true,
        sourceType: 'csv',
        fileName: sheet.fileName,
      })
      setReport(nextReport)
      access.onImported()
      access.onCatalogChanged()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Import refusé.')
    } finally {
      setBusy(false)
    }
  }

  const grainLabel = GRAIN_OPTIONS.find((option) => option.id === grain)?.label
  const canReview = Boolean(sheet && result && !result.blockedReason)
  const skillsReady = (result?.missingSkillCodes.length ?? 0) === 0
  const canConfirm = canReview && skillsReady

  return (
    <section className="rounded-3xl border border-line bg-card p-5 shadow-card">
      <ol className="flex flex-wrap gap-2">
        {STEPS.map((label, index) => (
          <li key={label}>
            <button
              type="button"
              onClick={() => {
                if (index < step) setStep(index)
              }}
              className={`rounded-full px-3 py-1 text-xs font-semibold ${
                index === step
                  ? 'bg-[#F4C430] text-[#0F2D46]'
                  : index < step
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-[#F7F6F1] text-slate-500'
              }`}
            >
              {index + 1}. {label}
            </button>
          </li>
        ))}
      </ol>

      {error ? (
        <p className="mt-4 rounded-2xl bg-[#f8e6e4] px-4 py-3 text-sm text-[#8d2b2b]">{error}</p>
      ) : null}
      {notice ? (
        <p className="mt-4 rounded-2xl bg-[#e5f4ef] px-4 py-3 text-sm text-[#0c5c48]">{notice}</p>
      ) : null}

      {step === 0 ? (
        <div className="mt-5 grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {GRAIN_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => chooseGrain(option.id)}
                className={`rounded-2xl border px-4 py-3 text-left ${
                  grain === option.id ? 'border-accent bg-[#f3faf7]' : 'border-line bg-card'
                }`}
              >
                <span className="block text-sm font-medium">{option.label}</span>
                <span className="mt-1 block text-xs text-muted">{option.detail}</span>
              </button>
            ))}
          </div>

          <label className="grid gap-2 text-sm">
            Modèle sauvegardé
            <select
              value={templateId}
              onChange={(event) => chooseTemplate(event.target.value)}
              className="h-10 rounded-xl border border-line bg-card px-3"
            >
              <option value="">Aucun modèle</option>
              {templates
                .filter((template) => template.grain === grain)
                .map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name}
                  </option>
                ))}
            </select>
          </label>

          <div
            onDragOver={(event) => {
              event.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault()
              setDragging(false)
              const file = event.dataTransfer.files[0]
              if (file) void acceptFile(file)
            }}
            className={`rounded-2xl border border-dashed px-4 py-8 text-center ${
              dragging ? 'border-accent bg-[#f3faf7]' : 'border-[#d9d0c4] bg-[#fbf8f2]'
            }`}
          >
            <Upload className="mx-auto h-5 w-5 text-accent" />
            <p className="mt-3 text-sm">Déposez un CSV ou un Excel. Le parsing reste dans le navigateur.</p>
            <label className="mt-4 inline-flex cursor-pointer">
              <input
                type="file"
                accept=".csv,.xlsx,.xls,text/csv"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  if (file) void acceptFile(file)
                  event.target.value = ''
                }}
              />
              <span className="rounded-full border border-line bg-card px-4 py-2 text-sm">Choisir un fichier</span>
            </label>
          </div>

          <div>
            <Button
              type="button"
              variant="secondary"
              onClick={() => applySheet(exampleSheet(grain))}
            >
              Charger un exemple
            </Button>
          </div>
        </div>
      ) : null}

      {step === 1 && sheet ? (
        <div className="mt-5 grid gap-4">
          <p className="text-sm text-muted">
            {sheet.fileName} · {sheet.headers.length} colonnes · {sheet.rows.length} lignes
          </p>
          <div className="grid gap-3">
            {fieldsFor(grain).map((field) => (
              <label key={field.key} className="grid gap-1 text-sm sm:grid-cols-[220px_1fr] sm:items-center">
                <span>
                  {field.label}
                  {field.required ? <span className="text-[#8d2b2b]"> *</span> : null}
                </span>
                <select
                  value={mapping[field.key] ?? ''}
                  onChange={(event) =>
                    setMapping((current) => ({ ...current, [field.key]: event.target.value }))
                  }
                  className="h-10 rounded-xl border border-line bg-card px-3"
                >
                  <option value="">— Ignorer —</option>
                  {sheet.headers.map((header) => (
                    <option key={header} value={header}>
                      {header}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>

          {grain === 'agent_daily' ? (
            <label className="flex items-start gap-3 rounded-2xl bg-[#fbf8f2] px-4 py-3 text-sm">
              <Checkbox
                checked={deduplicate}
                onCheckedChange={(checked) => setDeduplicate(checked === true)}
                className="mt-0.5"
              />
              <span>Le temps d&apos;état (loggé/aux) est un total journée répété sur chaque skill</span>
            </label>
          ) : (
            <p className="text-sm text-muted">Le flux global ne porte pas de temps d&apos;état agent.</p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={templateName}
              onChange={(event) => setTemplateName(event.target.value)}
              placeholder="Nom du modèle"
              className="max-w-xs"
            />
            <Button
              type="button"
              variant="secondary"
              disabled={!access.canWrite || templateName.trim() === '' || busy}
              onClick={() => void saveTemplate()}
            >
              Sauvegarder ce mapping comme modèle
            </Button>
          </div>

          <div className="flex justify-end">
            <Button type="button" disabled={!canReview} onClick={() => setStep(2)}>
              Contrôler
            </Button>
          </div>
        </div>
      ) : null}

      {step === 2 && result ? (
        <div className="mt-5 grid gap-4">
          <div className="flex flex-wrap gap-2">
            <Badge tone="accent">{result.validRows.length} lignes valides</Badge>
            {result.ignoredCount > 0 ? (
              <Badge tone="warn">{result.ignoredCount} lignes ignorées</Badge>
            ) : null}
            {grain === 'agent_daily' && result.newAgentCodes.length > 0 ? (
              <Badge tone="neutral">
                {result.newAgentCodes.length} nouveaux agents détectés (seront créés automatiquement dans People)
              </Badge>
            ) : null}
          </div>

          {result.blockedReason ? <p className="text-sm text-[#8d2b2b]">{result.blockedReason}</p> : null}

          {result.issues.length > 0 ? (
            <ul className="grid gap-1 text-sm text-[#8a4b12]">
              {result.issues.map((issue) => (
                <li key={`${issue.line}-${issue.message}`}>
                  Ligne {issue.line} : {issue.message}
                </li>
              ))}
              {result.issueCount > result.issues.length ? (
                <li>et {result.issueCount - result.issues.length} autre(s) alerte(s)</li>
              ) : null}
            </ul>
          ) : (
            <p className="text-sm text-muted">Aucune date invalide ni valeur négative.</p>
          )}

          {result.mergedGrains > 0 ? (
            <p className="text-sm text-muted">
              {result.mergedGrains} grain(s) en double seront additionnés avant l&apos;écriture.
            </p>
          ) : null}

          {grain === 'agent_daily' && deduplicate && result.stateTimeGroups > 0 ? (
            <p className="text-sm text-muted">
              Les temps loggé, disponible et auxiliaire seront conservés sur la première compétence de
              chaque agent, puis remis à 0 sur les skills suivantes du même jour.
            </p>
          ) : null}

          {result.missingSkillCodes.length > 0 ? (
            <div className="rounded-2xl border border-[#e7d3b0] bg-[#fbf6ee] p-4">
              <p className="text-sm font-medium">Compétences absentes du référentiel</p>
              <p className="mt-1 text-sm text-muted">
                Choisissez leur activité pour les créer avant d&apos;écrire.
              </p>
              <div className="mt-3 grid gap-2">
                {result.missingSkillCodes.map((code) => (
                  <label key={code} className="grid items-center gap-2 text-sm sm:grid-cols-[160px_1fr]">
                    <span className="font-mono">{code}</span>
                    <select
                      value={skillChannels[code] ?? 'voice'}
                      onChange={(event) =>
                        setSkillChannels((current) => ({
                          ...current,
                          [code]: event.target.value as ActivityChannel,
                        }))
                      }
                      className="h-10 rounded-xl border border-line bg-card px-3"
                    >
                      {ACTIVITY_CHANNELS.map((channel) => (
                        <option key={channel.id} value={channel.id}>
                          {channel.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <Button type="button" className="mt-4" disabled={busy} onClick={() => void createSkills()}>
                Créer les compétences
              </Button>
            </div>
          ) : null}

          <div className="flex justify-end">
            <Button type="button" disabled={!canConfirm} onClick={() => setStep(3)}>
              Continuer
            </Button>
          </div>
        </div>
      ) : null}

      {step === 3 && result && sheet ? (
        <div className="mt-5 grid gap-4">
          <dl className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-2xl bg-[#fbf8f2] px-4 py-3">
              <dt className="text-xs text-muted">Grain</dt>
              <dd className="mt-1 text-sm font-medium">{grainLabel}</dd>
            </div>
            <div className="rounded-2xl bg-[#fbf8f2] px-4 py-3">
              <dt className="text-xs text-muted">Lignes à écrire</dt>
              <dd className="mt-1 font-mono text-sm">{result.validRows.length}</dd>
            </div>
            <div className="rounded-2xl bg-[#fbf8f2] px-4 py-3">
              <dt className="text-xs text-muted">Fichier</dt>
              <dd className="mt-1 truncate text-sm">{sheet.fileName}</dd>
            </div>
          </dl>

          {report ? (
            <div className="grid gap-4">
              <div className="rounded-2xl bg-[#e5f4ef] px-4 py-4 text-sm" aria-live="polite">
                <p className="font-medium">Import enregistré</p>
                <p className="mt-2 font-mono">rows_processed : {report.rows_processed}</p>
                <p className="font-mono">agents_auto_created : {report.agents_auto_created}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="secondary" onClick={importAnother}>
                  Importer un autre fichier
                </Button>
                {report.agents_auto_created > 0 ? (
                  <Button asChild>
                    <Link href="/dashboard/people">Voir et compléter les agents dans People →</Link>
                  </Button>
                ) : null}
              </div>
            </div>
          ) : (
            <Button
              type="button"
              disabled={!access.canWrite || busy || !canConfirm}
              onClick={() => void writeBatch()}
            >
              {access.canWrite
                ? 'Écrire dans EZ Suite'
                : access.organizationId
                  ? 'Écriture réservée aux managers'
                  : 'Écriture inactive sans session'}
            </Button>
          )}
        </div>
      ) : null}
    </section>
  )
}
