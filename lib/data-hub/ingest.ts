import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, ImportGrain, ImportSource, Json } from '@/types/database'

export type IngestReport = {
  rows_processed: number
  agents_auto_created: number
}

export async function submitIngest(
  supabase: SupabaseClient<Database>,
  input: {
    organizationId: string
    grain: ImportGrain
    rows: Json
    deduplicateStateTimes: boolean
    sourceType: ImportSource
    fileName: string | null
  },
): Promise<IngestReport> {
  if (input.grain === 'agent_daily') {
    const { data, error } = await supabase.rpc('ingest_agent_daily_batch', {
      p_org_id: input.organizationId,
      p_rows: input.rows,
      p_deduplicate_state_times: input.deduplicateStateTimes,
      p_source_type: input.sourceType,
      p_file_name: input.fileName,
    })
    if (error || !data) throw new Error(error?.message ?? 'Import sans réponse.')
    return data
  }

  const { data, error } = await supabase.rpc('ingest_queue_daily_batch', {
    p_org_id: input.organizationId,
    p_rows: input.rows,
    p_source_type: input.sourceType,
    p_file_name: input.fileName,
  })
  if (error || !data) throw new Error(error?.message ?? 'Import sans réponse.')
  return data
}
