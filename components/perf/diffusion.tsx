'use client'

import { useMemo, useState } from 'react'
import { kpiStatus, measureKpi, previousPeriod } from '@/lib/perf/engine'
import { buildNarrative, formatKpiValue } from '@/lib/perf/present'
import { formatIsoFr } from '@/lib/people/dates'
import type { PerfCatalog, PerfKpi, PerfScope } from '@/components/perf/types'

export function DiffusionModals({
  catalog,
  scope,
  kpis,
  mode,
  onClose,
}: {
  catalog: PerfCatalog
  scope: PerfScope
  kpis: PerfKpi[]
  mode: 'point' | 'brief' | null
  onClose: () => void
}) {
  const [perimeter, setPerimeter] = useState<'Équipe active' | 'Vision globale' | 'Splitté par équipe'>('Vision globale')
  const [tone, setTone] = useState<'terrain' | 'direction'>('terrain')
  const [intro, setIntro] = useState('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const narrative = useMemo(() => narrativeFor(catalog, scope, kpis, perimeter), [catalog, kpis, perimeter, scope])

  async function draft() {
    const draftText = [intro, narrative.body].filter(Boolean).join('\n\n')
    setBusy(true)
    try {
      const response = await fetch('/api/perf/ai-summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draft: draftText, tone }),
      })
      const payload = (await response.json()) as { text?: string }
      setText(payload.text || draftText)
    } catch {
      setText(draftText)
    } finally {
      setBusy(false)
    }
  }

  if (!mode) return null
  const flash = narrative.flash
  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center bg-[#0F2D46]/40 p-4">
      <section className="mt-10 w-full max-w-2xl rounded-2xl border border-[#E2E0D8] bg-white p-5">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-xl font-bold text-[#0F2D46]">{mode === 'point' ? 'Point Perf' : 'Brief Flash — Teams / WhatsApp'}</h2>
          <button type="button" onClick={onClose} className="text-sm font-semibold text-[#0F2D46]">Fermer</button>
        </div>
        {mode === 'point' ? (
          <div className="mt-4 grid gap-3">
            <select className="h-10 rounded-xl border border-[#E2E0D8] px-3 text-sm" value={perimeter} onChange={(event) => setPerimeter(event.target.value as typeof perimeter)}>
              <option>Équipe active</option>
              <option>Vision globale</option>
              <option>Splitté par équipe</option>
            </select>
            <p className="text-sm font-semibold text-[#0F2D46]">{narrative.subject}</p>
            <textarea className="min-h-20 rounded-xl border border-[#E2E0D8] p-3 text-sm" value={intro} onChange={(event) => setIntro(event.target.value)} placeholder="Introduction" />
            <div className="inline-grid grid-flow-col rounded-full border border-[#E2E0D8] p-1">
              <button type="button" onClick={() => setTone('terrain')} className={`rounded-full px-3 py-1 text-sm ${tone === 'terrain' ? 'bg-[#F4C430] font-semibold text-[#0F2D46]' : ''}`}>Synthèse Terrain (WhatsApp/Slack)</button>
              <button type="button" onClick={() => setTone('direction')} className={`rounded-full px-3 py-1 text-sm ${tone === 'direction' ? 'bg-[#F4C430] font-semibold text-[#0F2D46]' : ''}`}>Note Direction (Email)</button>
            </div>
            <button type="button" disabled={busy} onClick={() => void draft()} className="w-fit rounded-xl bg-[#F4C430] px-4 py-2 text-sm font-semibold text-[#0F2D46] hover:brightness-95">✨ Rédiger l'analyse IA</button>
            <textarea className="min-h-48 rounded-xl border border-[#E2E0D8] p-3 text-sm" value={text || narrative.body} readOnly />
            <button type="button" onClick={() => void navigator.clipboard.writeText(text || narrative.body)} className="w-fit rounded-xl border border-[#E2E0D8] px-4 py-2 text-sm font-semibold text-[#0F2D46]">Copier le compte-rendu</button>
          </div>
        ) : (
          <div className="mt-4 grid gap-3">
            <pre className="whitespace-pre-wrap rounded-2xl bg-[#F7F6F1] p-4 text-sm text-[#0F2D46]">{flash}</pre>
            <p className="text-xs text-slate-500">{onTargetCount(kpis, catalog, scope)} objectifs atteints · {formatIsoFr(scope.start)} – {formatIsoFr(scope.end)}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => void navigator.clipboard.writeText(flash)} className="rounded-xl bg-[#F4C430] px-4 py-2 text-sm font-semibold text-[#0F2D46]">Copier le texte</button>
              <a className="rounded-xl border border-[#E2E0D8] px-4 py-2 text-sm font-semibold text-[#0F2D46]" href={`https://wa.me/?text=${encodeURIComponent(flash)}`} target="_blank" rel="noreferrer">WhatsApp</a>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}

function narrativeFor(catalog: PerfCatalog, scope: PerfScope, kpis: PerfKpi[], perimeter: string) {
  const active = kpis.filter((kpi) => kpi.active)
  const teamName = catalog.teams.find((team) => team.id === scope.teamId)?.name ?? 'Organisation'
  const scopeLabel = perimeter === 'Équipe active' ? teamName : perimeter === 'Splitté par équipe' ? 'Toutes les équipes' : 'Organisation'
  const rows = active.map((kpi) => {
    const value = measureKpi(catalog.source, perimeter === 'Équipe active' ? scope : { ...scope, teamId: null }, kpi.formula)
    return {
      name: kpi.name,
      valueLabel: formatKpiValue(value, kpi.unit),
      targetLabel: formatKpiValue(kpi.target, kpi.unit),
      status: kpiStatus(value, kpi.target, kpi.direction),
      direction: kpi.direction,
    }
  })
  const split = perimeter === 'Splitté par équipe'
    ? catalog.teams.map((team) => `${team.name} : ${active.filter((kpi) => kpiStatus(measureKpi(catalog.source, { ...scope, teamId: team.id }, kpi.formula), kpi.target, kpi.direction) === 'on_target').length}/${active.length}`).join('\n')
    : ''
  const narrative = buildNarrative(scopeLabel, `${formatIsoFr(scope.start)} – ${formatIsoFr(scope.end)}`, rows)
  return split ? { ...narrative, body: `${narrative.body}\n\n${split}`, flash: `${narrative.flash}\n${split}` } : narrative
}

function onTargetCount(kpis: PerfKpi[], catalog: PerfCatalog, scope: PerfScope) {
  const active = kpis.filter((kpi) => kpi.active)
  const held = active.filter((kpi) => kpiStatus(measureKpi(catalog.source, scope, kpi.formula), kpi.target, kpi.direction) === 'on_target').length
  return `${held}/${active.length}`
}

export async function exportWorkbook(catalog: PerfCatalog, scope: PerfScope, kpis: PerfKpi[]) {
  const XLSX = await import('xlsx')
  const active = kpis.filter((kpi) => kpi.active)
  const summary = active.map((kpi) => {
    const value = measureKpi(catalog.source, scope, kpi.formula)
    const before = measureKpi(catalog.source, { ...scope, ...previousPeriod(scope.start, scope.end) }, kpi.formula)
    return { KPI: kpi.name, Valeur: value, 'P-1': before, Cible: kpi.target, Statut: kpiStatus(value, kpi.target, kpi.direction) ?? '' }
  })
  const daily = Array.from(new Set(catalog.source.agentFacts.map((row) => row.date))).sort().map((date) => {
    const record: Record<string, string | number | null> = { Date: date }
    for (const kpi of active) record[kpi.name] = measureKpi(catalog.source, { ...scope, start: date, end: date }, kpi.formula)
    return record
  })
  const agents = catalog.agents.map((agent) => {
    const record: Record<string, string | number | null> = { Agent: agent.name }
    for (const kpi of active) record[kpi.name] = measureKpi(catalog.source, { ...scope, agentId: agent.id }, kpi.formula)
    return record
  })
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(summary), 'Synthèse KPI')
  XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(daily), 'Détail Journalier')
  XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(agents), 'Détail Agents')
  XLSX.writeFile(book, 'pilotage-perf.xlsx')
}

export function ExportsView({ catalog, scope, kpis }: { catalog: PerfCatalog; scope: PerfScope; kpis: PerfKpi[] }) {
  const active = kpis.filter((kpi) => kpi.active)
  return (
    <div className="mt-6 grid gap-4">
      <section className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void exportWorkbook(catalog, scope, kpis)} className="rounded-xl bg-[#F4C430] px-4 py-2 text-sm font-semibold text-[#0F2D46] hover:brightness-95">Télécharger .xlsx</button>
        <button type="button" onClick={() => window.print()} className="rounded-xl border border-[#E2E0D8] bg-white px-4 py-2 text-sm font-semibold text-[#0F2D46]">Imprimer</button>
      </section>
      <article className="print-sheet rounded-2xl border border-[#E2E0D8] bg-white p-5" style={{ borderTop: `6px solid ${catalog.brand.primary}` }}>
        <div className="flex items-center justify-between gap-3">
          <div>
            {catalog.brand.logo ? <img src={catalog.brand.logo} alt="" className="mb-2 h-10 object-contain" /> : null}
            <h2 className="text-xl font-bold" style={{ color: catalog.brand.primary }}>Point de performance</h2>
            <p className="text-sm text-slate-500">{formatIsoFr(scope.start)} – {formatIsoFr(scope.end)}</p>
          </div>
          <span className="rounded-full px-3 py-1 text-xs font-semibold text-[#0F2D46]" style={{ background: catalog.brand.secondary }}>Kit marque</span>
        </div>
        <ul className="mt-4 grid gap-2">
          {active.map((kpi) => (
            <li key={kpi.id} className="flex justify-between text-sm">
              <span>{kpi.name}</span>
              <strong>{formatKpiValue(measureKpi(catalog.source, scope, kpi.formula), kpi.unit)}</strong>
            </li>
          ))}
        </ul>
      </article>
      <style>{`@media print { body * { visibility: hidden } .print-sheet, .print-sheet * { visibility: visible } .print-sheet { position: absolute; inset: 0; } }`}</style>
    </div>
  )
}
