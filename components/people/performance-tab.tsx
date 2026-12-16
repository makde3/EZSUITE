'use client'

import { useEffect, useMemo, useState } from 'react'
import { loadFacts, type PeopleAgent, type PeopleClient, type PeopleSkill } from '@/lib/people/data'
import { currentYear } from '@/lib/people/dates'
import {
  formatCount,
  formatDuration,
  formatPercent,
  formatScore,
  summarizeFacts,
  type FactNumbers,
} from '@/lib/people/metrics'
import { controlClass } from '@/lib/people/labels'

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-[#fbf8f2] px-4 py-3">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 text-lg font-semibold tracking-tight">{value}</p>
    </div>
  )
}

export function PerformanceTab({
  supabase,
  organizationId,
  agent,
  teamName,
  peerIds,
  skills,
}: {
  supabase: PeopleClient
  organizationId: string
  agent: PeopleAgent
  teamName: string | null
  peerIds: string[]
  skills: PeopleSkill[]
}) {
  const [year, setYear] = useState(currentYear())
  const [skillId, setSkillId] = useState('')
  const [compareTeam, setCompareTeam] = useState(false)
  const [agentFacts, setAgentFacts] = useState<FactNumbers[]>([])
  const [teamFacts, setTeamFacts] = useState<FactNumbers[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const peerKey = peerIds.slice().sort().join(',')

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    const ids = compareTeam ? [...new Set([agent.id, ...peerKey.split(',').filter(Boolean)])] : [agent.id]
    loadFacts(supabase, organizationId, ids, year)
      .then((rows) => {
        if (cancelled) return
        setAgentFacts(rows.filter((row) => row.agentId === agent.id))
        setTeamFacts(rows)
        setError(null)
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'Compteurs illisibles.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [supabase, organizationId, agent.id, year, compareTeam, peerKey])

  const years = useMemo(() => {
    return [0, 1, 2, 3].map((offset) => currentYear() - offset)
  }, [])

  const filteredAgent = skillId ? agentFacts.filter((row) => row.skillId === skillId) : agentFacts
  const filteredTeam = skillId ? teamFacts.filter((row) => row.skillId === skillId) : teamFacts
  const agentMetrics = summarizeFacts(filteredAgent)
  const teamMetrics = summarizeFacts(filteredTeam)

  return (
    <div className="grid gap-4">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">
          Année
          <select className={controlClass} value={year} onChange={(event) => setYear(Number(event.target.value))}>
            {years.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          Compétence
          <select className={controlClass} value={skillId} onChange={(event) => setSkillId(event.target.value)}>
            <option value="">Toutes les compétences</option>
            {skills.map((skill) => (
              <option key={skill.id} value={skill.id}>
                {skill.code}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="h-4 w-4 accent-accent"
          checked={compareTeam}
          disabled={!teamName}
          onChange={(event) => setCompareTeam(event.target.checked)}
        />
        Comparer à l’équipe{teamName ? ` ${teamName}` : ''}
      </label>
      {!teamName ? <p className="text-sm text-muted">Aucune équipe en cours : la comparaison n’est pas disponible.</p> : null}
      {error ? <p className="rounded-2xl bg-[#f8e6e4] px-4 py-3 text-sm text-[#8d2b2b]">{error}</p> : null}
      {loading ? <p className="text-sm text-muted">Lecture des compteurs…</p> : null}

      <div>
        <p className="text-sm font-medium">Cet agent · {year}</p>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Metric label="Volumes traités" value={formatCount(agentMetrics.volume)} />
          <Metric label="DMT moyenne" value={formatDuration(agentMetrics.ahtSec)} />
          <Metric label="Taux d’occupation" value={formatPercent(agentMetrics.occupancy)} />
          <Metric label="CSAT moyenne" value={formatScore(agentMetrics.csat)} />
        </div>
      </div>

      {compareTeam && teamName ? (
        <div>
          <p className="text-sm font-medium">
            {teamName} · {year}
          </p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Metric label="Volumes traités" value={formatCount(teamMetrics.volume)} />
            <Metric label="DMT moyenne" value={formatDuration(teamMetrics.ahtSec)} />
            <Metric label="Taux d’occupation" value={formatPercent(teamMetrics.occupancy)} />
            <Metric label="CSAT moyenne" value={formatScore(teamMetrics.csat)} />
          </div>
        </div>
      ) : null}

      {!loading && filteredAgent.length === 0 ? (
        <p className="text-sm text-muted">Aucun compteur sur cette période.</p>
      ) : null}
    </div>
  )
}
