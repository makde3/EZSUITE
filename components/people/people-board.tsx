'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/components/PageHeader'
import { PEOPLE_TABS, type PeopleTab } from '@/components/Sidebar'
import { AbsencesTab } from '@/components/people/absences-tab'
import { AgentDrawer } from '@/components/people/agent-drawer'
import { CockpitTab } from '@/components/people/cockpit-tab'
import { HrImportDialog } from '@/components/people/hr-import-dialog'
import { NewAgentDialog } from '@/components/people/new-agent-dialog'
import { NomenclatureTab } from '@/components/people/nomenclature-tab'
import { SchedulesTab } from '@/components/people/schedules-tab'
import { SettingsTab } from '@/components/people/settings-tab'
import { TeamsDrawer } from '@/components/people/teams-drawer'
import { useDashboard } from '@/components/dashboard/shell'
import { GuidedSpotlight } from '@/components/onboarding/guided-spotlight'
import { useOnboardingOptional } from '@/components/onboarding/context'
import { getBrowserSupabase } from '@/lib/supabase/browser'
import { currentAssignment } from '@/lib/people/assignment'
import {
  assignAgents,
  deleteAgent,
  loadPeopleCatalog,
  upsertAgentSkills,
  type PeopleAgent,
  type PeopleAgentSkill,
  type PeopleCatalog,
  type PeopleClient,
  type PeopleTeam,
} from '@/lib/people/data'
import { formatIsoFr, seniorityLabel, todayIso } from '@/lib/people/dates'
import { controlClass, STATUS_LABEL } from '@/lib/people/labels'
import type { AgentStatus, OrgRole } from '@/types/database'

const WRITERS = new Set<OrgRole>(['owner', 'admin', 'manager'])
const ADMINS = new Set<OrgRole>(['owner', 'admin'])
const SCREEN_COPY: Record<PeopleTab, { title: string; description: string }> = {
  cockpit: { title: 'Cockpit ETP', description: 'Capacité nette, démarque et couverture de pause.' },
  effectifs: { title: 'Effectifs', description: 'Complétez les fiches agents importées.' },
  absences: { title: 'Absences', description: 'Déclarez, validez ou annulez les absences.' },
  plannings: { title: 'Plannings', description: 'Semaine, rotations et activités hors-flux.' },
  nomenclature: { title: 'Nomenclature', description: 'Préfixe, équipes, skills et codes de démarque.' },
  parametres: { title: 'Paramètres', description: 'Rôles, jours fériés et jeu de démonstration.' },
}

const SUGGESTED_ACTIVITIES = [
  { name: 'Front', channel: 'voice' },
  { name: 'Middle', channel: 'chat' },
  { name: 'Back', channel: 'backoffice' },
  { name: 'Commerce', channel: 'email' },
] as const

const emptyCatalog: PeopleCatalog = {
  agents: [],
  teams: [],
  assignments: [],
  skills: [],
  agentSkills: [],
  activities: [],
}

function formatHours(value: number) {
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(value)
}

export function PeopleBoard() {
  const { membership } = useDashboard()
  const onboarding = useOnboardingOptional()
  const canWrite = WRITERS.has(membership.role)
  const canAdmin = ADMINS.has(membership.role)
  const router = useRouter()
  const searchParams = useSearchParams()
  const requested = searchParams.get('tab')
  const screen: PeopleTab = PEOPLE_TABS.some(([id]) => id === requested) ? (requested as PeopleTab) : 'cockpit'
  const guidePeople =
    Boolean(onboarding?.ready && onboarding.progress.guide_visible && onboarding.current === 'people_configured')
  const [supabase, setSupabase] = useState<PeopleClient | null>(null)
  const [catalog, setCatalog] = useState<PeopleCatalog>(emptyCatalog)
  const [banner, setBanner] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [teamFilter, setTeamFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState<'' | AgentStatus>('')
  const [skillFilter, setSkillFilter] = useState('')
  const [completionOnly, setCompletionOnly] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [moveTeamId, setMoveTeamId] = useState('')
  const [moveDate, setMoveDate] = useState(todayIso())
  const [skillId, setSkillId] = useState('')
  const [skillDate, setSkillDate] = useState(todayIso())
  const [skillLevel, setSkillLevel] = useState('1')
  const [openAgentId, setOpenAgentId] = useState<string | null>(null)
  const [dialog, setDialog] = useState<'agent' | 'import' | 'teams' | null>(null)

  const reload = useCallback(async () => {
    const client = getBrowserSupabase()
    if (!client) {
      setSupabase(null)
      setBanner('Supabase n’est pas configuré.')
      setLoading(false)
      return
    }
    setSupabase(client)
    setLoading(true)
    try {
      const next = await loadPeopleCatalog(client, membership.organizationId)
      setCatalog(next)
      setSelected((current) => current.filter((id) => next.agents.some((agent) => agent.id === id)))
      setBanner(null)
    } catch (caught) {
      setBanner(caught instanceof Error ? caught.message : 'Référentiel illisible.')
    } finally {
      setLoading(false)
    }
  }, [membership.organizationId])

  useEffect(() => {
    void reload()
  }, [reload])

  useEffect(() => {
    if (!onboarding?.ready || onboarding.progress.people_configured) return
    if (catalog.teams.length > 0 && catalog.skills.length > 0) {
      onboarding.completeMilestone('people_configured')
    }
  }, [catalog.skills.length, catalog.teams.length, onboarding])

  const today = todayIso()
  const teamById = useMemo(() => new Map(catalog.teams.map((team) => [team.id, team])), [catalog.teams])
  const skillsByAgent = useMemo(() => {
    const map = new Map<string, PeopleAgentSkill[]>()
    for (const row of catalog.agentSkills) {
      const list = map.get(row.agentId) ?? []
      list.push(row)
      map.set(row.agentId, list)
    }
    return map
  }, [catalog.agentSkills])
  function teamOf(agentId: string) {
    const current = currentAssignment(catalog.assignments, agentId, today)
    return current ? teamById.get(current.teamId) ?? null : null
  }

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('fr')
    return catalog.agents.filter((agent) => {
      if (completionOnly && !agent.needsCompletion) return false
      if (statusFilter && agent.status !== statusFilter) return false
      const team = teamOf(agent.id)
      if (teamFilter === 'none' && team) return false
      if (teamFilter && teamFilter !== 'none' && team?.id !== teamFilter) return false
      if (skillFilter && !(skillsByAgent.get(agent.id) ?? []).some((row) => row.skillId === skillFilter)) return false
      if (!needle) return true
      return [agent.employeeCode, agent.fullName, agent.email ?? ''].some((value) =>
        value.toLocaleLowerCase('fr').includes(needle),
      )
    })
  }, [catalog.agents, catalog.assignments, completionOnly, query, skillFilter, skillsByAgent, statusFilter, teamFilter, teamById, today])

  const completionCount = catalog.agents.filter((agent) => agent.needsCompletion).length
  const openAgent = catalog.agents.find((agent) => agent.id === openAgentId) ?? null
  const allVisibleSelected = filtered.length > 0 && filtered.every((agent) => selected.includes(agent.id))

  function toggle(agentId: string) {
    setSelected((current) =>
      current.includes(agentId) ? current.filter((id) => id !== agentId) : [...current, agentId],
    )
  }

  function toggleVisible() {
    setSelected((current) => {
      const visible = new Set(filtered.map((agent) => agent.id))
      if (allVisibleSelected) return current.filter((id) => !visible.has(id))
      return [...new Set([...current, ...visible])]
    })
  }

  async function runBulkMove() {
    if (!supabase || !moveTeamId || !moveDate || selected.length === 0) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const result = await assignAgents(supabase, {
        organizationId: membership.organizationId,
        agentIds: selected,
        teamId: moveTeamId,
        startDate: moveDate,
      })
      await reload()
      setNotice(
        result.failures.length > 0
          ? `${result.done} affectation(s) enregistrée(s). ${result.failures[0]}`
          : `${result.done} agent(s) affecté(s) à partir du ${formatIsoFr(moveDate)}.`,
      )
      if (result.failures.length === 0) setSelected([])
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Affectation impossible.')
    } finally {
      setBusy(false)
    }
  }

  async function runBulkSkill() {
    if (!supabase || !skillId || !skillDate || selected.length === 0) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await upsertAgentSkills(supabase, {
        organizationId: membership.organizationId,
        agentIds: selected,
        skillId,
        acquiredDate: skillDate,
        proficiencyLevel: Number(skillLevel),
      })
      await reload()
      setNotice(`Compétence ajoutée pour ${selected.length} agent(s).`)
      setSelected([])
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Compétence impossible.')
    } finally {
      setBusy(false)
    }
  }

  const completionLabel =
    completionCount === 1
      ? '1 agent importé via le Data Hub est à compléter'
      : `${completionCount} agents importés via le Data Hub sont à compléter`

  async function addActivity(name: string, channel: 'voice' | 'chat' | 'email' | 'backoffice') {
    if (!supabase) return
    const code = name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
    const { error: insertError } = await supabase.from('activities').insert({
      organization_id: membership.organizationId,
      code,
      name,
      channel_type: channel,
    })
    if (insertError) setError(insertError.message)
    else await reload()
  }

  async function deactivate(agent: PeopleAgent) {
    if (!supabase) return
    const { error: updateError } = await supabase
      .from('agents')
      .update({ status: 'inactive' })
      .eq('organization_id', membership.organizationId)
      .eq('id', agent.id)
    if (updateError) setError(updateError.message)
    else await reload()
  }

  async function removeAgent(agent: PeopleAgent) {
    if (!supabase) return
    try {
      await deleteAgent(supabase, membership.organizationId, agent.id)
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Suppression impossible.')
    }
  }

  const copy = SCREEN_COPY[screen]

  function activateSimulation() {
    onboarding?.completeMilestone('people_configured')
    setNotice('Mode simulation activé : Forecast utilisera les ETP d’exemple ou saisis manuellement.')
    router.push('/dashboard/wfm?guide=1')
  }

  return (
    <main className="bg-[#F7F6F1] p-6 lg:p-8">
      <PageHeader
        eyebrow="Équipes & People"
        title={copy.title}
        description={copy.description}
        action={
          screen === 'effectifs' ? (
            <>
              <Button type="button" disabled={!canWrite || !supabase} onClick={() => setDialog('agent')}>
                + Nouvel agent
              </Button>
              <Button type="button" variant="secondary" disabled={!canWrite || !supabase} onClick={() => setDialog('import')}>
                Importer CSV/Excel
              </Button>
            </>
          ) : null
        }
      />

      {banner ? (
        <p className="mt-5 rounded-2xl border border-[#e7d3b0] bg-[#f8ead7] px-4 py-3 text-sm text-[#6a4314]">{banner}</p>
      ) : null}
      {!canWrite && !banner ? <p className="mt-5 text-sm text-muted">Rôle lecteur : consultation seule.</p> : null}

      {guidePeople ? (
        <section
          data-onboarding="people-setup"
          className="mt-5 rounded-2xl border border-[#F4C430]/60 bg-white p-4"
        >
          <p className="text-sm font-semibold text-[#0F2D46]">Configurer les capacités pour le dimensionnement</p>
          <p className="mt-1 text-sm text-slate-600">
            Créez au moins une équipe et une skill, ou activez la simulation pour tester Forecast sans effectifs réels.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" onClick={() => router.push('/dashboard/people?tab=nomenclature&guide=1')}>
              Ouvrir la nomenclature
            </Button>
            <Button type="button" variant="secondary" data-onboarding="people-simulate" onClick={activateSimulation}>
              Activer le mode simulation
            </Button>
          </div>
        </section>
      ) : null}
      <GuidedSpotlight
        tipId="people-setup"
        target="people-setup"
        title="Capacités People"
        why="Le plan Forecast compare les ETP requis aux ETP nets People. Sans équipes/skills, la couverture reste à 0 %."
        active={guidePeople}
      />

      {supabase && screen === 'cockpit' ? (
        <CockpitTab supabase={supabase} organizationId={membership.organizationId} catalog={catalog} />
      ) : null}
      {supabase && screen === 'absences' ? (
        <AbsencesTab
          supabase={supabase}
          organizationId={membership.organizationId}
          catalog={catalog}
          canWrite={canWrite}
        />
      ) : null}
      {supabase && screen === 'plannings' ? (
        <SchedulesTab
          supabase={supabase}
          organizationId={membership.organizationId}
          catalog={catalog}
          canWrite={canWrite}
        />
      ) : null}
      {supabase && screen === 'nomenclature' ? (
        <NomenclatureTab
          supabase={supabase}
          organizationId={membership.organizationId}
          catalog={catalog}
          canWrite={canWrite}
          onChanged={reload}
        />
      ) : null}
      {supabase && screen === 'parametres' ? (
        <SettingsTab
          supabase={supabase}
          organizationId={membership.organizationId}
          canAdmin={canAdmin}
          onChanged={reload}
        />
      ) : null}

      {screen === 'effectifs' && completionCount > 0 ? (
        <button
          type="button"
          onClick={() => {
            router.replace('/dashboard/people?tab=effectifs')
            setCompletionOnly(true)
            setQuery('')
            setTeamFilter('')
            setStatusFilter('')
            setSkillFilter('')
          }}
          className="mt-3 w-full rounded-2xl border border-[#e7d3b0] bg-[#f8ead7] px-4 py-3 text-left text-sm text-[#8a4b12]"
        >
          <span className="font-medium">{completionLabel}</span>
          <span className="mt-1 block text-xs">Afficher uniquement ces fiches.</span>
        </button>
      ) : null}

      {screen === 'effectifs' ? (
      <>
      <section className="mt-4 rounded-2xl border border-[#E2E0D8] bg-white p-4">
        <h2 className="font-display text-lg font-semibold">Activités</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          {catalog.activities.map((activity) => (
            <Badge key={activity.id}>{activity.name}</Badge>
          ))}
          {SUGGESTED_ACTIVITIES.filter(
            (item) => !catalog.activities.some((activity) => activity.name.toLowerCase() === item.name.toLowerCase()),
          ).map((item) => (
            <Button
              key={item.name}
              type="button"
              size="sm"
              variant="secondary"
              disabled={!canWrite}
              onClick={() => void addActivity(item.name, item.channel)}
            >
              + {item.name}
            </Button>
          ))}
        </div>
      </section>
      <section className="mt-5 rounded-2xl border border-[#E2E0D8] bg-white p-4">
        <div className="grid gap-3 lg:grid-cols-[1.4fr_1fr_1fr_1fr_auto]">
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Matricule, nom, email..." />
          <select className={controlClass} value={teamFilter} onChange={(event) => setTeamFilter(event.target.value)}>
            <option value="">Toutes les équipes</option>
            <option value="none">Sans équipe</option>
            {catalog.teams.map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
          </select>
          <select
            className={controlClass}
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value as '' | AgentStatus)}
          >
            <option value="">Tous les statuts</option>
            {Object.entries(STATUS_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <select className={controlClass} value={skillFilter} onChange={(event) => setSkillFilter(event.target.value)}>
            <option value="">Toutes les compétences</option>
            {catalog.skills.map((skill) => (
              <option key={skill.id} value={skill.id}>
                {skill.code}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 accent-accent"
              checked={completionOnly}
              onChange={(event) => setCompletionOnly(event.target.checked)}
            />
            À compléter
          </label>
        </div>
      </section>

      {selected.length > 0 ? (
        <section className="mt-4 rounded-2xl border border-[#E2E0D8] bg-white p-4">
          <p className="text-sm font-medium">{selected.length} agent(s) sélectionné(s)</p>
          <div className="mt-3 grid gap-3 lg:grid-cols-[1fr_auto_auto]">
            <select className={controlClass} value={moveTeamId} onChange={(event) => setMoveTeamId(event.target.value)}>
              <option value="">Équipe</option>
              {catalog.teams.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
            </select>
            <input type="date" className={controlClass} value={moveDate} onChange={(event) => setMoveDate(event.target.value)} />
            <Button type="button" disabled={!canWrite || busy || !moveTeamId || !moveDate} onClick={() => void runBulkMove()}>
              Affecter à une équipe à partir du {moveDate ? formatIsoFr(moveDate) : '…'}
            </Button>
          </div>
          <div className="mt-3 grid gap-3 lg:grid-cols-[1fr_auto_auto_auto]">
            <select className={controlClass} value={skillId} onChange={(event) => setSkillId(event.target.value)}>
              <option value="">Compétence</option>
              {catalog.skills
                .filter((skill) => skill.isActive)
                .map((skill) => (
                  <option key={skill.id} value={skill.id}>
                    {skill.code}
                  </option>
                ))}
            </select>
            <input type="date" className={controlClass} value={skillDate} onChange={(event) => setSkillDate(event.target.value)} />
            <select className={controlClass} value={skillLevel} onChange={(event) => setSkillLevel(event.target.value)}>
              <option value="1">Niveau 1</option>
              <option value="2">Niveau 2</option>
              <option value="3">Niveau 3</option>
            </select>
            <Button
              type="button"
              variant="secondary"
              disabled={!canWrite || busy || !skillId || !skillDate}
              onClick={() => void runBulkSkill()}
            >
              Ajouter une compétence à partir du {skillDate ? formatIsoFr(skillDate) : '…'}
            </Button>
          </div>
          <button type="button" className="mt-3 text-sm text-muted underline-offset-2 hover:underline" onClick={() => setSelected([])}>
            Annuler la sélection
          </button>
        </section>
      ) : null}

      {error ? <p className="mt-4 rounded-2xl bg-[#f8e6e4] px-4 py-3 text-sm text-[#8d2b2b]">{error}</p> : null}
      {notice ? <p className="mt-4 rounded-2xl bg-[#e5f4ef] px-4 py-3 text-sm text-[#0c5c48]">{notice}</p> : null}

      <section className="mt-4 overflow-x-auto rounded-2xl border border-[#E2E0D8] bg-white">
        <table className="w-full min-w-[860px] text-left text-sm">
          <thead className="border-b border-[#E2E0D8] text-xs font-semibold uppercase tracking-wider text-slate-400">
            <tr>
              <th className="px-4 py-3">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-accent"
                  checked={allVisibleSelected}
                  onChange={toggleVisible}
                  aria-label="Sélectionner les agents affichés"
                />
              </th>
              <th className="px-3 py-3">Matricule</th>
              <th className="px-3 py-3">Nom prénom</th>
              <th className="px-3 py-3">Équipe</th>
              <th className="px-3 py-3">Manager</th>
              <th className="px-3 py-3">Site</th>
              <th className="px-3 py-3">Contrat</th>
              <th className="px-3 py-3">Ancienneté</th>
              <th className="px-3 py-3">Statut</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={9} className="px-4 py-8 text-muted">
                  Chargement du référentiel…
                </td>
              </tr>
            ) : null}
            {!loading && filtered.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-4 py-8 text-muted">
                  Aucun agent ne correspond.
                </td>
              </tr>
            ) : null}
            {filtered.map((agent) => (
              <AgentRow
                key={agent.id}
                agent={agent}
                team={teamOf(agent.id) ?? null}
                selected={selected.includes(agent.id)}
                today={today}
                canWrite={canWrite}
                onToggle={() => toggle(agent.id)}
                onOpen={() => setOpenAgentId(agent.id)}
                onDeactivate={() => void deactivate(agent)}
                onDelete={() => void removeAgent(agent)}
              />
            ))}
          </tbody>
        </table>
      </section>
      </>
      ) : null}

      {openAgent && supabase ? (
        <AgentDrawer
          supabase={supabase}
          organizationId={membership.organizationId}
          agent={openAgent}
          teams={catalog.teams}
          assignments={catalog.assignments}
          skills={catalog.skills}
          agentSkills={catalog.agentSkills}
          canWrite={canWrite}
          onClose={() => setOpenAgentId(null)}
          onChanged={reload}
        />
      ) : null}
      {dialog === 'agent' && supabase ? (
        <NewAgentDialog
          supabase={supabase}
          organizationId={membership.organizationId}
          teams={catalog.teams}
          onClose={() => setDialog(null)}
          onCreated={reload}
        />
      ) : null}
      {dialog === 'import' && supabase ? (
        <HrImportDialog
          supabase={supabase}
          organizationId={membership.organizationId}
          onClose={() => setDialog(null)}
          onImported={reload}
        />
      ) : null}
      {dialog === 'teams' && supabase ? (
        <TeamsDrawer
          supabase={supabase}
          organizationId={membership.organizationId}
          teams={catalog.teams}
          canWrite={canWrite}
          onClose={() => setDialog(null)}
          onChanged={reload}
        />
      ) : null}
    </main>
  )
}

function AgentRow({
  agent,
  team,
  selected,
  today,
  canWrite,
  onToggle,
  onOpen,
  onDeactivate,
  onDelete,
}: {
  agent: PeopleAgent
  team: PeopleTeam | null
  selected: boolean
  today: string
  canWrite: boolean
  onToggle: () => void
  onOpen: () => void
  onDeactivate: () => void
  onDelete: () => void
}) {
  return (
    <tr className="border-b border-line last:border-0 hover:bg-[#fbf8f2]">
      <td className="px-4 py-3">
        <input
          type="checkbox"
          className="h-4 w-4 accent-accent"
          checked={selected}
          onChange={onToggle}
          aria-label={`Sélectionner ${agent.fullName}`}
        />
      </td>
      <td className="px-3 py-3 font-mono text-xs">{agent.employeeCode}</td>
      <td className="px-3 py-3">
        <button type="button" className="text-left" onClick={onOpen}>
          <span className="block font-medium">{agent.fullName}</span>
          <span className="text-xs text-muted">{agent.email || 'E-mail manquant'}</span>
        </button>
        {agent.needsCompletion ? <Badge tone="warn">À compléter</Badge> : null}
      </td>
      <td className="px-3 py-3">
        {team ? (
          <>
            <span className="block">{team.name}</span>
            <span className="font-mono text-xs text-muted">{team.code || '—'}</span>
          </>
        ) : (
          <span className="text-muted">Sans équipe</span>
        )}
      </td>
      <td className="px-3 py-3">{team?.managerName || '—'}</td>
      <td className="px-3 py-3">{agent.site || '—'}</td>
      <td className="px-3 py-3">
        {agent.contractType} · {formatHours(agent.weeklyContractHours)} h
      </td>
      <td className="px-3 py-3">{seniorityLabel(agent.entryDate, today)}</td>
      <td className="px-3 py-3">
        <Badge tone={agent.status === 'active' ? 'accent' : agent.status === 'onboarding' ? 'warn' : 'neutral'}>
          {STATUS_LABEL[agent.status]}
        </Badge>
        {canWrite ? (
          <span className="mt-2 flex flex-col items-start gap-1">
            {agent.status !== 'inactive' ? (
              <button type="button" className="text-xs font-semibold text-[#0F2D46]" onClick={onDeactivate}>
                Passer en inactif
              </button>
            ) : null}
            <button type="button" className="text-xs font-semibold text-[#0F2D46]" onClick={onOpen}>
              Modifier
            </button>
            <button type="button" className="text-xs font-semibold text-red-600" onClick={onDelete}>
              Supprimer
            </button>
          </span>
        ) : null}
      </td>
    </tr>
  )
}
