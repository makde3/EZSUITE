import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, OrgRole } from '@/types/database'

export type HubAccess = {
  supabase: SupabaseClient<Database> | null
  organizationId: string | null
  role: OrgRole | null
  canWrite: boolean
  canAdmin: boolean
  agentCodes: string[]
  skillCodes: string[]
  onCatalogChanged: () => void
  onImported: () => void
}
