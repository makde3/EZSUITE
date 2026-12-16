'use client'

import { useState } from 'react'
import { deltaRatio, kpiStatus, measureKpi, previousPeriod } from '@/lib/perf/engine'
import { formatDelta, formatKpiValue, statusClass } from '@/lib/perf/present'
import { STATUS_LABEL } from '@/lib/perf/engine'
import type { PerfCatalog, PerfKpi, PerfScope } from '@/components/perf/types'

export function CockpitView({ catalog, scope, kpis }: { catalog: PerfCatalog; scope: PerfScope; kpis: PerfKpi[] }) {
  const [slice, setSlice] = useState<'team' | 'skill' | 'agent'>('team')
  const active = kpis.filter((kpi) => kpi.active)
  const previous = previousPeriod(scope.start, scope.end)
  const rows = active.map((kpi) => {
    const value = measureKpi(catalog.source, scope, kpi.formula)
    const before = measureKpi(catalog.source, { ...scope, ...previous }, kpi.formula)
    return { kpi, value, before, status: kpiStatus(value, kpi.target, kpi.direction) }
  })

  const groups =
    slice === 'team'
      ? catalog.teams.map((team) => ({ id: team.id, label: team.name, teamId: team.id, skillId: null, agentId: null }))
      : slice === 'skill'
        ? catalog.skills.map((skill) => ({ id: skill.id, label: skill.code, teamId: scope.teamId, skillId: skill.id, agentId: null }))
        : catalog.agents.map((agent) => ({ id: agent.id, label: agent.name, teamId: scope.teamId, skillId: scope.skillId, agentId: agent.id }))

  return (
    <div className="mt-6 grid gap-4">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {rows.map((row) => (
          <article key={row.kpi.id} className="rounded-2xl border border-[#E2E0D8] bg-white p-5">
            <div className="flex items-start justify-between gap-3">
              <p className="text-sm font-medium text-slate-500">{row.kpi.name}</p>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${statusClass(row.status)}`}>
                {row.status ? STATUS_LABEL[row.status] : 'Sans cible'}
              </span>
            </div>
            <p className="text-3xl font-bold text-[#0F2D46]">{formatKpiValue(row.value, row.kpi.unit)}</p>
            <p className="text-xs text-slate-400">
              {formatDelta(deltaRatio(row.value, row.before))} vs P-1 · cible {formatKpiValue(row.kpi.target, row.kpi.unit)}
            </p>
          </article>
        ))}
      </div>
      {active.length === 0 ? (
        <p className="rounded-2xl border border-[#E2E0D8] bg-white p-5 text-sm text-slate-500">
          Aucun KPI actif. Activez un pack dans le dictionnaire.
        </p>
      ) : null}
      <section className="overflow-x-auto rounded-2xl border border-[#E2E0D8] bg-white">
        <div className="inline-grid grid-flow-col rounded-full border border-[#E2E0D8] bg-white p-1 m-4">
          {(['team', 'skill', 'agent'] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setSlice(value)}
              className={`rounded-full px-4 py-1.5 text-sm ${slice === value ? 'bg-[#F4C430] font-semibold text-[#0F2D46]' : 'text-[#0F2D46]'}`}
            >
              {value === 'team' ? 'Par Équipe' : value === 'skill' ? 'Par Skill' : 'Par Agent'}
            </button>
          ))}
        </div>
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="border-b border-[#E2E0D8] text-xs font-semibold uppercase tracking-wider text-slate-400">
            <tr>
              <th className="px-4 py-3">{slice === 'team' ? 'Équipe' : slice === 'skill' ? 'Skill' : 'Agent'}</th>
              {active.map((kpi) => (
                <th key={kpi.id} className="px-3 py-3">{kpi.name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => (
              <tr key={group.id} className="border-b border-[#E2E0D8] last:border-0">
                <td className="px-4 py-3 font-medium text-[#0F2D46]">{group.label}</td>
                {active.map((kpi) => {
                  const value = measureKpi(catalog.source, { ...scope, teamId: group.teamId, skillId: group.skillId, agentId: group.agentId }, kpi.formula)
                  const status = kpiStatus(value, kpi.target, kpi.direction)
                  return (
                    <td key={kpi.id} className="px-3 py-3">
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${statusClass(status)}`}>
                        {formatKpiValue(value, kpi.unit)}
                      </span>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  )
}
