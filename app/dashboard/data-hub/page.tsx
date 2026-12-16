'use client'

import { useCallback, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ApiAccess } from '@/components/data-hub/api-access'
import type { HubAccess } from '@/components/data-hub/access'
import { DailyEntry } from '@/components/data-hub/daily-entry'
import { FileImport } from '@/components/data-hub/file-import'
import { ImportJournal } from '@/components/data-hub/import-journal'
import { DataHubAssistant } from '@/components/onboarding/data-hub-assistant'
import { PageHeader } from '@/components/brand/page-header'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useDashboard } from '@/components/dashboard/shell'
import { getBrowserSupabase } from '@/lib/supabase/browser'
import type { Database, OrgRole } from '@/types/database'

const WRITERS = new Set<OrgRole>(['owner', 'admin', 'manager'])
const ADMINS = new Set<OrgRole>(['owner', 'admin'])

export default function DataHubPage() {
  const { membership } = useDashboard()
  const organizationId = membership.organizationId
  const role = membership.role
  const [agentCodes, setAgentCodes] = useState<string[]>([])
  const [skillCodes, setSkillCodes] = useState<string[]>([])
  const [journalRevision, setJournalRevision] = useState(0)
  const [catalogRevision, setCatalogRevision] = useState(0)
  const [supabase, setSupabase] = useState<SupabaseClient<Database> | null>(null)
  const [banner, setBanner] = useState<string | null>(null)

  useEffect(() => {
    const client = getBrowserSupabase()
    setSupabase(client)
    setBanner(
      client
        ? null
        : 'Supabase n’est pas configuré. Le fichier est analysé dans le navigateur ; l’écriture, la saisie et les clés API restent inactives.',
    )
  }, [])

  const refreshCatalog = useCallback(async () => {
    if (!supabase || !organizationId) {
      setAgentCodes([])
      setSkillCodes([])
      return
    }
    const [agents, skills] = await Promise.all([
      supabase.from('agents').select('employee_code').eq('organization_id', organizationId),
      supabase.from('skills').select('code').eq('organization_id', organizationId),
    ])
    if (!agents.error) setAgentCodes((agents.data ?? []).map((row) => row.employee_code))
    if (!skills.error) setSkillCodes((skills.data ?? []).map((row) => row.code))
  }, [supabase, organizationId])

  useEffect(() => {
    void refreshCatalog()
  }, [refreshCatalog, catalogRevision])

  const access: HubAccess = {
    supabase,
    organizationId,
    role,
    canWrite: role != null && WRITERS.has(role),
    canAdmin: role != null && ADMINS.has(role),
    agentCodes,
    skillCodes,
    onCatalogChanged: () => setCatalogRevision((value) => value + 1),
    onImported: () => setJournalRevision((value) => value + 1),
  }

  return (
    <main className="bg-[#F7F6F1] p-6 lg:p-8">
      <PageHeader
        eyebrow="Data Hub"
        title="Data Hub"
        description="Importez les compteurs bruts, saisissez la journée, ou poussez le même lot par API."
      />

      {banner ? (
        <p className="mt-5 rounded-2xl border border-[#e7d3b0] bg-[#f8ead7] px-4 py-3 text-sm text-[#6a4314]">
          {banner}
        </p>
      ) : role && !WRITERS.has(role) ? (
        <p className="mt-5 text-sm text-muted">Rôle lecteur : consultation seule.</p>
      ) : null}

      <div className="mt-6">
        <DataHubAssistant access={access} />
      </div>

      <Tabs defaultValue="file" className="mt-6">
        <TabsList>
          <TabsTrigger value="file">Import fichier</TabsTrigger>
          <TabsTrigger value="daily">Saisie quotidienne</TabsTrigger>
          <TabsTrigger value="api">API & intégrations</TabsTrigger>
        </TabsList>
        <TabsContent value="file">
          <FileImport access={access} />
        </TabsContent>
        <TabsContent value="daily">
          <DailyEntry access={access} />
        </TabsContent>
        <TabsContent value="api">
          <ApiAccess access={access} />
        </TabsContent>
      </Tabs>

      <ImportJournal access={access} revision={journalRevision} />
    </main>
  )
}
