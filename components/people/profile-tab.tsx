'use client'

import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  assignAgents,
  updateAgentProfile,
  type PeopleAgent,
  type PeopleAgentSkill,
  type PeopleAssignment,
  type PeopleClient,
  type PeopleSkill,
  type PeopleTeam,
} from '@/lib/people/data'
import { formatIsoFr, todayIso } from '@/lib/people/dates'
import { parseEmail, parseHours } from '@/lib/people/hr-file'
import { controlClass, STATUS_LABEL } from '@/lib/people/labels'
import type { AgentStatus } from '@/types/database'

export function ProfileTab({
  supabase,
  organizationId,
  agent,
  teams,
  assignments,
  skills,
  agentSkills,
  canWrite,
  onChanged,
}: {
  supabase: PeopleClient
  organizationId: string
  agent: PeopleAgent
  teams: PeopleTeam[]
  assignments: PeopleAssignment[]
  skills: PeopleSkill[]
  agentSkills: PeopleAgentSkill[]
  canWrite: boolean
  onChanged: () => Promise<void>
}) {
  const [name, setName] = useState(agent.fullName)
  const [email, setEmail] = useState(agent.email ?? '')
  const [hours, setHours] = useState(String(agent.weeklyContractHours))
  const [status, setStatus] = useState<AgentStatus>(agent.status)
  const [site, setSite] = useState(agent.site ?? '')
  const [contractType, setContractType] = useState(agent.contractType)
  const [entryDate, setEntryDate] = useState(agent.entryDate ?? '')
  const [productiveRate, setProductiveRate] = useState(String(agent.productiveRate))
  const [teamId, setTeamId] = useState('')
  const [startDate, setStartDate] = useState(todayIso())
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const teamName = new Map(teams.map((team) => [team.id, team.name]))
  const skillName = new Map(skills.map((skill) => [skill.id, skill.code]))
  const history = [
    ...assignments
      .filter((row) => row.agentId === agent.id)
      .map((row) => ({
        key: row.id,
        date: row.startDate,
        title: teamName.get(row.teamId) ?? 'Équipe',
        detail: `${formatIsoFr(row.startDate)} → ${row.endDate ? formatIsoFr(row.endDate) : 'en cours'}`,
      })),
    ...agentSkills
      .filter((row) => row.agentId === agent.id)
      .map((row) => ({
        key: row.id,
        date: row.acquiredDate,
        title: skillName.get(row.skillId) ?? 'Compétence',
        detail: `Acquise le ${formatIsoFr(row.acquiredDate)} · niveau ${row.proficiencyLevel}`,
      })),
  ].sort((left, right) => right.date.localeCompare(left.date) || left.title.localeCompare(right.title, 'fr'))

  async function saveProfile(event: FormEvent) {
    event.preventDefault()
    const trimmed = name.trim()
    const parsedEmail = parseEmail(email)
    const parsedHours = parseHours(hours, Number.NaN)
    if (!trimmed) {
      setError('Le nom est obligatoire.')
      return
    }
    if (parsedEmail === undefined) {
      setError('E-mail invalide.')
      return
    }
    if (parsedHours == null || Number.isNaN(parsedHours)) {
      setError('Contrat hebdomadaire invalide.')
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const rate = Number(productiveRate)
      if (!Number.isInteger(rate) || rate < 0 || rate > 100) {
        setError('Le taux productif est un entier entre 0 et 100.')
        setBusy(false)
        return
      }
      await updateAgentProfile(supabase, {
        organizationId,
        agentId: agent.id,
        name: trimmed,
        email: parsedEmail,
        hours: parsedHours,
        status,
        site: site.trim() || null,
        contractType: contractType.trim() || 'CDI',
        entryDate: entryDate || null,
        productiveRate: rate,
      })
      setNotice('Fiche enregistrée.')
      await onChanged()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Enregistrement impossible.')
    } finally {
      setBusy(false)
    }
  }

  async function moveTeam() {
    if (!teamId || !startDate) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const result = await assignAgents(supabase, {
        organizationId,
        agentIds: [agent.id],
        teamId,
        startDate,
      })
      if (result.failures[0]) throw new Error(result.failures[0])
      setNotice('Mobilité enregistrée.')
      await onChanged()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Mobilité impossible.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-5">
      {error ? <p className="rounded-2xl bg-[#f8e6e4] px-4 py-3 text-sm text-[#8d2b2b]">{error}</p> : null}
      {notice ? <p className="rounded-2xl bg-[#e5f4ef] px-4 py-3 text-sm text-[#0c5c48]">{notice}</p> : null}

      <form className="grid gap-3" onSubmit={(event) => void saveProfile(event)}>
        <label className="grid gap-1 text-sm">
          Nom
          <Input value={name} onChange={(event) => setName(event.target.value)} disabled={!canWrite} />
        </label>
        <label className="grid gap-1 text-sm">
          E-mail
          <Input type="email" value={email} onChange={(event) => setEmail(event.target.value)} disabled={!canWrite} />
        </label>
        <label className="grid gap-1 text-sm">
          Contrat hebdomadaire (h)
          <Input value={hours} onChange={(event) => setHours(event.target.value)} disabled={!canWrite} inputMode="decimal" />
        </label>
        <label className="grid gap-1 text-sm">
          Site
          <Input value={site} onChange={(event) => setSite(event.target.value)} disabled={!canWrite} />
        </label>
        <label className="grid gap-1 text-sm">
          Type de contrat
          <Input value={contractType} onChange={(event) => setContractType(event.target.value)} disabled={!canWrite} />
        </label>
        <label className="grid gap-1 text-sm">
          Date d’entrée
          <input type="date" className={controlClass} value={entryDate} disabled={!canWrite} onChange={(event) => setEntryDate(event.target.value)} />
        </label>
        <label className="grid gap-1 text-sm">
          Taux productif (%)
          <Input value={productiveRate} onChange={(event) => setProductiveRate(event.target.value)} disabled={!canWrite} />
        </label>
        <label className="grid gap-1 text-sm">
          Statut
          <select
            className={controlClass}
            value={status}
            disabled={!canWrite}
            onChange={(event) => setStatus(event.target.value as AgentStatus)}
          >
            {Object.entries(STATUS_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className="flex justify-end">
          <Button type="submit" disabled={!canWrite || busy}>
            Enregistrer la fiche
          </Button>
        </div>
      </form>

      <div className="rounded-2xl border border-line bg-card p-4">
        <p className="text-sm font-medium">Mobilité d’équipe</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto]">
          <select className={controlClass} value={teamId} disabled={!canWrite} onChange={(event) => setTeamId(event.target.value)}>
            <option value="">Choisir une équipe</option>
            {teams.map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
          </select>
          <input
            type="date"
            className={controlClass}
            value={startDate}
            disabled={!canWrite}
            onChange={(event) => setStartDate(event.target.value)}
          />
        </div>
        <Button type="button" className="mt-3" disabled={!canWrite || busy || !teamId || !startDate} onClick={() => void moveTeam()}>
          Enregistrer la mobilité au {startDate ? formatIsoFr(startDate) : '…'}
        </Button>
      </div>

      <div>
        <p className="text-sm font-medium">Historique</p>
        {history.length === 0 ? <p className="mt-2 text-sm text-muted">Aucune affectation ni compétence.</p> : null}
        <ol className="mt-3 grid gap-3 border-l border-line pl-4">
          {history.map((event) => (
            <li key={event.key} className="relative">
              <span className="absolute -left-[1.3rem] top-1.5 h-2 w-2 rounded-full bg-accent" />
              <p className="text-sm font-medium">{event.title}</p>
              <p className="text-xs text-muted">{event.detail}</p>
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}
