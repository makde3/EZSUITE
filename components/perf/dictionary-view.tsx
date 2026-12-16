'use client'

import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { parseFormula } from '@/lib/perf/engine'
import { PACKS } from '@/lib/perf/present'
import type { KpiTerm } from '@/types/database'
import type { PerfCatalog } from '@/components/perf/types'
import { UPSERT_CONFLICT, type Database } from '@/types/database'

const FILTERS = [
  ['all', 'Tous'],
  ['voice', 'Voix'],
  ['email', 'Ticketing'],
  ['quality', 'Qualité'],
  ['wfm', 'Capacité & WFM'],
] as const

export function DictionaryView({
  supabase,
  organizationId,
  catalog,
  canAdmin,
  onChanged,
}: {
  supabase: SupabaseClient<Database>
  organizationId: string
  catalog: PerfCatalog
  canAdmin: boolean
  onChanged: () => Promise<void>
}) {
  const [query, setQuery] = useState('')
  const [channel, setChannel] = useState<(typeof FILTERS)[number][0]>('all')
  const [error, setError] = useState<string | null>(null)
  const activeCount = catalog.settings.filter((row) => row.teamId == null && row.active).length
  const visible = catalog.definitions.filter((kpi) => {
    const needle = query.trim().toLocaleLowerCase('fr')
    if (needle && !`${kpi.name} ${kpi.code}`.toLocaleLowerCase('fr').includes(needle)) return false
    if (channel !== 'all' && kpi.channel !== channel) return false
    return true
  })

  async function upsertRows(
    rows: { organization_id: string; kpi_id: string; team_id: string | null; is_active: boolean; target_value: number | null }[],
  ) {
    const first = await supabase.from('org_kpi_settings').upsert(rows, { onConflict: UPSERT_CONFLICT.orgKpiSettings })
    if (!first.error) {
      setError(null)
      await onChanged()
      return
    }
    if (!/team_id|does not exist|schema cache|ON CONFLICT/i.test(first.error.message)) {
      setError(first.error.message)
      return
    }
    const legacy = rows.map(({ team_id: _teamId, ...row }) => row)
    const second = await supabase.from('org_kpi_settings').upsert(legacy, { onConflict: 'organization_id,kpi_id' })
    if (second.error) setError(second.error.message)
    else {
      setError(null)
      await onChanged()
    }
  }

  async function save(kpiId: string, active: boolean, target: number | null) {
    await upsertRows([{ organization_id: organizationId, kpi_id: kpiId, team_id: null, is_active: active, target_value: target }])
  }

  async function applyPack(targets: Record<string, number>) {
    const codes = new Set(Object.keys(targets))
    const rows = catalog.definitions
      .filter((kpi) => codes.has(kpi.code) || catalog.settings.some((row) => row.kpiId === kpi.id && row.teamId == null && row.active))
      .map((kpi) => ({
        organization_id: organizationId,
        kpi_id: kpi.id,
        team_id: null,
        is_active: codes.has(kpi.code),
        target_value: codes.has(kpi.code)
          ? targets[kpi.code]
          : catalog.settings.find((row) => row.kpiId === kpi.id && row.teamId == null)?.target ?? null,
      }))
    await upsertRows(rows)
  }

  return (
    <div className="mt-6 grid gap-4">
      <p className="w-fit rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
        {activeCount} KPI actifs — Recommandé : 5 à 9 KPI pour un pilotage lisible
      </p>
      {error ? <p className="rounded-2xl bg-[#f8e6e4] px-4 py-3 text-sm text-[#8d2b2b]">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        {PACKS.map((pack) => (
          <button key={pack.id} type="button" disabled={!canAdmin} onClick={() => void applyPack(pack.targets)} className="rounded-xl bg-[#F4C430] px-4 py-2 text-sm font-semibold text-[#0F2D46] hover:brightness-95 disabled:opacity-50">
            {pack.name}
          </button>
        ))}
      </div>
      <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Rechercher un KPI" className="h-10 max-w-md rounded-xl border border-[#E2E0D8] bg-white px-3 text-sm" />
      <div className="inline-grid w-fit grid-flow-col rounded-full border border-[#E2E0D8] bg-white p-1">
        {FILTERS.map(([id, label]) => (
          <button key={id} type="button" onClick={() => setChannel(id)} className={`rounded-full px-3 py-1 text-sm ${channel === id ? 'bg-[#F4C430] font-semibold text-[#0F2D46]' : 'text-[#0F2D46]'}`}>
            {label}
          </button>
        ))}
      </div>
      <div className="grid gap-3">
        {visible.map((kpi) => {
          const setting = catalog.settings.find((row) => row.kpiId === kpi.id && row.teamId == null)
          return (
            <KpiCard
              key={kpi.id}
              name={kpi.name}
              description={kpi.description}
              formula={kpi.formula}
              tip={kpi.tip}
              hint={kpi.hint}
              active={setting?.active ?? false}
              target={setting?.target ?? null}
              canAdmin={canAdmin}
              onSave={(active, target) => void save(kpi.id, active, target)}
            />
          )
        })}
      </div>
    </div>
  )
}

function KpiCard({
  name,
  description,
  formula,
  tip,
  hint,
  active,
  target,
  canAdmin,
  onSave,
}: {
  name: string
  description: string
  formula: unknown
  tip: string | null
  hint: string | null
  active: boolean
  target: number | null
  canAdmin: boolean
  onSave: (active: boolean, target: number | null) => void
}) {
  const [value, setValue] = useState(target == null ? '' : String(target))
  useEffect(() => {
    setValue(target == null ? '' : String(target))
  }, [target])
  return (
    <article className="rounded-2xl border border-[#E2E0D8] bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-bold text-[#0F2D46]">{name}</h3>
        <button type="button" disabled={!canAdmin} onClick={() => onSave(!active, value === '' ? null : Number(value))} className="rounded-xl bg-[#F4C430] px-4 py-2 text-sm font-semibold text-[#0F2D46] disabled:opacity-50">
          {active ? 'Désactiver' : 'Activer'}
        </button>
      </div>
      <label className="mt-3 grid max-w-xs gap-1 text-sm text-slate-500">
        Objectif
        <input value={value} onChange={(event) => setValue(event.target.value)} onBlur={() => onSave(active, value === '' ? null : Number(value))} className="h-10 rounded-xl border border-[#E2E0D8] px-3 text-[#0F2D46]" inputMode="decimal" />
      </label>
      <p className="mt-3 text-xs font-semibold tracking-wider text-slate-400">CE QUE ÇA MESURE</p>
      <p className="text-sm text-[#0F2D46]">{description}</p>
      <p className="mt-3 text-xs font-semibold tracking-wider text-slate-400">MODE DE CALCUL</p>
      <p className="text-sm text-[#0F2D46]">{formulaText(formula)}</p>
      {tip ? <p className="mt-3 rounded-xl bg-[#F4C430]/30 px-3 py-2 text-sm text-[#0F2D46]">Conseil Data — {tip}</p> : null}
      <p className="mt-3 text-xs font-semibold tracking-wider text-slate-400">COLONNE DATA HUB</p>
      <p className="text-sm text-[#0F2D46]">{hint || '—'}</p>
    </article>
  )
}

function formulaText(formula: unknown) {
  const parsed = parseFormula(formula)
  if (!parsed) return 'Formule non reconnue.'
  if (parsed.aggregation === 'ratio') {
    const scale = parsed.scale === 100 ? ', exprimé en pourcentage' : parsed.scale === 3600 ? ', ramené à l’heure' : ''
    return `Ratio${scale} : ${termText(parsed.numerator)} / ${termText(parsed.denominator)}.`
  }
  const label = parsed.aggregation === 'stock' ? 'Stock en fin de période' : 'Somme sur la période'
  return `${label} : ${termText(parsed.value)}.`
}

function termText(term: KpiTerm): string {
  if (term.op === 'add') return term.terms.map(termText).join(' + ')
  if (term.op === 'mul') return `${term.factor} × (${termText(term.term)})`
  const op = term.op === 'avg' ? 'moyenne' : term.op === 'last_by_date' ? 'dernier jour' : 'somme'
  return `${op} de ${term.field.replaceAll('_', ' ')}`
}
