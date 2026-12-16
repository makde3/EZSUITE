'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { PERF_TABS, type PerfTab } from '@/components/Sidebar'
import { AnalyticsView } from '@/components/perf/analytics-view'
import { BrandView } from '@/components/perf/brand-view'
import { CockpitView } from '@/components/perf/cockpit-view'
import { DictionaryView } from '@/components/perf/dictionary-view'
import { DiffusionModals, ExportsView } from '@/components/perf/diffusion'
import { resolveKpis, type PerfCatalog, type PerfScope } from '@/components/perf/types'
import { useDashboard } from '@/components/dashboard/context'
import { getBrowserSupabase } from '@/lib/supabase/browser'
import { currentAssignment } from '@/lib/people/assignment'
import { enumeratePeriod } from '@/lib/people/capacity'
import { eachIsoDate, endOfMonth, endOfWeek, formatIsoFr, shiftIsoDate, startOfMonth, startOfWeek, todayIso } from '@/lib/people/dates'
import { controlClass } from '@/lib/people/labels'
import { previousPeriod } from '@/lib/perf/engine'
import { loadPerfCatalog } from '@/lib/perf/load'
import type { Database } from '@/types/database'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { OrgRole } from '@/types/database'

const ADMINS = new Set<OrgRole>(['owner', 'admin'])

const COPY: Record<PerfTab, { title: string; description: string }> = {
  cockpit: { title: 'Cockpit', description: 'Objectifs tenus, écarts et comparaison par équipe, skill ou agent.' },
  analytique: { title: 'Analytique', description: 'Volumes et taux sur deux échelles, jour par jour.' },
  point: { title: 'Cockpit', description: 'Le point de performance s’ouvre sur la période affichée.' },
  brief: { title: 'Cockpit', description: 'Le brief court reprend les alertes de la période affichée.' },
  exports: { title: 'Exports', description: 'Classeur Excel et impression au kit marque.' },
  dictionnaire: { title: 'Dictionnaire KPI', description: 'Activez les indicateurs et fixez les objectifs.' },
  charte: { title: 'Charte & Logo', description: 'Couleurs et logo repris sur les exports imprimés.' },
}

const emptyCatalog: PerfCatalog = {
  source: { agentFacts: [], queueFacts: [], absences: [], agents: [], skills: [], assignments: [], agentSkillIds: [] },
  definitions: [],
  settings: [],
  teams: [],
  skills: [],
  activities: [],
  agents: [],
  capacity: {
    agents: [],
    absences: [],
    schedules: [],
    holidays: [],
    offFlowCodes: new Set(),
    skillActivityIds: new Map(),
    standardDayHours: 7.5,
  },
  brand: { primary: '#0F2D46', secondary: '#F4C430', logo: null },
  schemaReady: true,
}

function shiftMonth(iso: string, delta: number) {
  const [year, month] = iso.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1 + delta, 1))
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-01`
}

export function PerfBoard() {
  const { membership } = useDashboard()
  const canAdmin = ADMINS.has(membership.role)
  const router = useRouter()
  const searchParams = useSearchParams()
  const requested = searchParams.get('tab')
  const screen: PerfTab = PERF_TABS.some(([id]) => id === requested) ? (requested as PerfTab) : 'cockpit'
  const [supabase, setSupabase] = useState<SupabaseClient<Database> | null>(null)
  const [catalog, setCatalog] = useState<PerfCatalog>(emptyCatalog)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [mode, setMode] = useState<'week' | 'month' | 'range'>('week')
  const [anchor, setAnchor] = useState(todayIso())
  const [rangeStart, setRangeStart] = useState(startOfWeek(todayIso()))
  const [rangeEnd, setRangeEnd] = useState(endOfWeek(todayIso()))
  const [teamId, setTeamId] = useState('')
  const [activityId, setActivityId] = useState('')
  const [skillId, setSkillId] = useState('')

  const period = useMemo(() => {
    if (mode === 'month') return { start: startOfMonth(anchor), end: endOfMonth(anchor) }
    if (mode === 'range') {
      const end = rangeEnd < rangeStart ? rangeStart : rangeEnd
      const capped = enumeratePeriod(rangeStart, end).slice(0, 35)
      return { start: capped[0] ?? rangeStart, end: capped[capped.length - 1] ?? rangeStart }
    }
    return { start: startOfWeek(anchor), end: endOfWeek(anchor) }
  }, [anchor, mode, rangeEnd, rangeStart])

  const reload = useCallback(async () => {
    const client = getBrowserSupabase()
    if (!client) {
      setSupabase(null)
      setError('Supabase n’est pas configuré.')
      setLoading(false)
      return
    }
    setSupabase(client)
    setLoading(true)
    try {
      const fetchStart = previousPeriod(period.start, period.end).start
      setCatalog(await loadPerfCatalog(client, membership.organizationId, fetchStart, period.end))
      setError(null)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Les indicateurs sont illisibles.')
    } finally {
      setLoading(false)
    }
  }, [membership.organizationId, period.end, period.start])

  useEffect(() => {
    void reload()
  }, [reload])

  const scope: PerfScope = {
    start: period.start,
    end: period.end,
    teamId: teamId || null,
    skillId: skillId || null,
    activityId: activityId || null,
  }
  const view = useMemo(() => scopedCatalog(catalog, scope), [catalog, scope])
  const kpis = useMemo(() => resolveKpis(view, scope.teamId), [scope.teamId, view])
  const previous = previousPeriod(period.start, period.end)
  const skills = catalog.skills.filter((skill) => !activityId || skill.activityId === activityId)
  const copy = COPY[screen]
  const modal = screen === 'point' ? 'point' : screen === 'brief' ? 'brief' : null

  return (
    <div className="bg-[#F7F6F1] p-6 lg:p-8">
      <PageHeader eyebrow="Pilotage & Perf" title={copy.title} description={copy.description} />
      <div className="mt-6 flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-xs font-medium text-slate-500">
          Équipe
          <select className={controlClass} value={teamId} onChange={(event) => setTeamId(event.target.value)}>
            <option value="">Toutes les équipes</option>
            {catalog.teams.map((team) => (
              <option key={team.id} value={team.id}>{team.name}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs font-medium text-slate-500">
          Activité
          <select
            className={controlClass}
            value={activityId}
            onChange={(event) => {
              setActivityId(event.target.value)
              setSkillId('')
            }}
          >
            <option value="">Toutes les activités</option>
            {catalog.activities.map((activity) => (
              <option key={activity.id} value={activity.id}>{activity.name}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs font-medium text-slate-500">
          Skill
          <select className={controlClass} value={skillId} onChange={(event) => setSkillId(event.target.value)}>
            <option value="">Tous les skills</option>
            {skills.map((skill) => (
              <option key={skill.id} value={skill.id}>{skill.code}</option>
            ))}
          </select>
        </label>
        <div className="inline-grid grid-flow-col rounded-full border border-[#E2E0D8] bg-white p-1">
          {(['week', 'month', 'range'] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setMode(value)}
              className={`rounded-full px-4 py-1.5 text-sm ${mode === value ? 'bg-[#F4C430] font-semibold text-[#0F2D46]' : 'text-[#0F2D46]'}`}
            >
              {value === 'week' ? 'Semaine' : value === 'month' ? 'Mois' : 'Plage libre'}
            </button>
          ))}
        </div>
        {mode !== 'range' ? (
          <span className="flex items-center gap-1">
            <button type="button" className="rounded-xl border border-[#E2E0D8] bg-white p-2 text-[#0F2D46]" onClick={() => setAnchor(mode === 'week' ? shiftIsoDate(anchor, -7) : shiftMonth(anchor, -1))} aria-label="Période précédente">
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button type="button" className="rounded-xl border border-[#E2E0D8] bg-white p-2 text-[#0F2D46]" onClick={() => setAnchor(mode === 'week' ? shiftIsoDate(anchor, 7) : shiftMonth(anchor, 1))} aria-label="Période suivante">
              <ChevronRight className="h-4 w-4" />
            </button>
          </span>
        ) : (
          <span className="flex flex-wrap items-center gap-2">
            <input type="date" className={controlClass} value={rangeStart} onChange={(event) => setRangeStart(event.target.value)} />
            <input type="date" className={controlClass} value={rangeEnd} onChange={(event) => setRangeEnd(event.target.value)} />
          </span>
        )}
      </div>
      <p className="mt-2 text-sm text-slate-500">
        {formatIsoFr(period.start)} – {formatIsoFr(period.end)} · vs période précédente {formatIsoFr(previous.start)} – {formatIsoFr(previous.end)}
      </p>
      {!catalog.schemaReady ? (
        <p className="mt-4 rounded-2xl border border-[#E2E0D8] bg-white px-4 py-3 text-sm text-[#0F2D46]">
          Appliquez la migration 005 pour les conseils Data, les objectifs par équipe et le kit marque. Les KPI se calculent déjà sur les faits importés.
        </p>
      ) : null}
      {error ? <p className="mt-4 rounded-2xl bg-[#f8e6e4] px-4 py-3 text-sm text-[#8d2b2b]">{error}</p> : null}
      {loading ? <p className="mt-4 text-sm text-slate-500">Chargement des faits…</p> : null}
      {screen === 'analytique' ? <AnalyticsView catalog={view} scope={scope} kpis={kpis} /> : null}
      {screen === 'exports' ? <ExportsView catalog={view} scope={scope} kpis={kpis} /> : null}
      {screen === 'dictionnaire' && supabase ? (
        <DictionaryView supabase={supabase} organizationId={membership.organizationId} catalog={catalog} canAdmin={canAdmin} onChanged={reload} />
      ) : null}
      {screen === 'charte' && supabase ? (
        <BrandView supabase={supabase} organizationId={membership.organizationId} catalog={catalog} canAdmin={canAdmin} onChanged={reload} />
      ) : null}
      {screen === 'cockpit' || modal ? <CockpitView catalog={view} scope={scope} kpis={kpis} /> : null}
      <DiffusionModals
        catalog={view}
        scope={scope}
        kpis={kpis}
        mode={modal}
        onClose={() => router.replace('/dashboard/perf?tab=cockpit')}
      />
    </div>
  )
}

function scopedCatalog(catalog: PerfCatalog, scope: PerfScope): PerfCatalog {
  const dates = eachIsoDate(scope.start, scope.end, false).filter((date) => date <= scope.end)
  const agents = catalog.capacity.agents.filter((agent) => {
    const onTeam = !scope.teamId || dates.some((date) => currentAssignment(catalog.source.assignments, agent.id, date)?.teamId === scope.teamId)
    const onSkill = !scope.skillId || agent.skillIds.includes(scope.skillId)
    const onActivity = !scope.activityId || agent.skillIds.some((id) => catalog.capacity.skillActivityIds.get(id) === scope.activityId)
    return onTeam && onSkill && onActivity
  })
  const ids = new Set(agents.map((agent) => agent.id))
  return {
    ...catalog,
    capacity: {
      ...catalog.capacity,
      agents,
      absences: catalog.capacity.absences.filter((row) => ids.has(row.agentId)),
      schedules: catalog.capacity.schedules.filter((row) => ids.has(row.agentId)),
    },
  }
}
