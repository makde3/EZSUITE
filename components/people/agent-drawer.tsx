'use client'

import { Drawer } from '@/components/people/drawer'
import { PerformanceTab } from '@/components/people/performance-tab'
import { ProfileTab } from '@/components/people/profile-tab'
import { SkillsTab } from '@/components/people/skills-tab'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { currentAssignment } from '@/lib/people/assignment'
import type {
  PeopleAgent,
  PeopleAgentSkill,
  PeopleAssignment,
  PeopleClient,
  PeopleSkill,
  PeopleTeam,
} from '@/lib/people/data'
import { todayIso } from '@/lib/people/dates'

export function AgentDrawer({
  supabase,
  organizationId,
  agent,
  teams,
  assignments,
  skills,
  agentSkills,
  canWrite,
  onClose,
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
  onClose: () => void
  onChanged: () => Promise<void>
}) {
  const today = todayIso()
  const current = currentAssignment(assignments, agent.id, today)
  const team = teams.find((item) => item.id === current?.teamId) ?? null
  const peerIds = team
    ? [
        ...new Set(
          assignments
            .filter(
              (row) =>
                row.teamId === team.id &&
                row.startDate <= today &&
                (row.endDate == null || row.endDate >= today),
            )
            .map((row) => row.agentId),
        ),
      ]
    : []

  return (
    <Drawer title={agent.fullName} subtitle={agent.employeeCode} onClose={onClose}>
      <Tabs defaultValue="profile">
        <TabsList>
          <TabsTrigger value="profile">Profil & équipes</TabsTrigger>
          <TabsTrigger value="skills">Compétences & absences</TabsTrigger>
          <TabsTrigger value="performance">Aperçu performance</TabsTrigger>
        </TabsList>
        <TabsContent value="profile">
          <ProfileTab
            key={agent.id}
            supabase={supabase}
            organizationId={organizationId}
            agent={agent}
            teams={teams}
            assignments={assignments}
            skills={skills}
            agentSkills={agentSkills}
            canWrite={canWrite}
            onChanged={onChanged}
          />
        </TabsContent>
        <TabsContent value="skills">
          <SkillsTab
            key={agent.id}
            supabase={supabase}
            organizationId={organizationId}
            agent={agent}
            skills={skills}
            agentSkills={agentSkills}
            canWrite={canWrite}
            onChanged={onChanged}
          />
        </TabsContent>
        <TabsContent value="performance">
          <PerformanceTab
            key={`${agent.id}:${team?.id ?? 'none'}`}
            supabase={supabase}
            organizationId={organizationId}
            agent={agent}
            teamName={team?.name ?? null}
            peerIds={peerIds}
            skills={skills}
          />
        </TabsContent>
      </Tabs>
    </Drawer>
  )
}
