import type { SupabaseClient } from '@supabase/supabase-js'
import { submitIngest } from '@/lib/data-hub/ingest'
import { normaliserCleSkill } from '@/lib/forecast/flash/skill-label'
import type { HistoryPoint } from '@/lib/wfm/engine'
import type { HubSkill } from '@/lib/wfm/load'
import type { Database, Json } from '@/types/database'

type Client = SupabaseClient<Database>

function skillCode(label: string) {
  const folded = label.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  const code = folded.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 64)
  return code || 'GENERAL'
}

function sameSkill(label: string, skill: { code: string; name: string }) {
  const key = normaliserCleSkill(label)
  return key === normaliserCleSkill(skill.code) || key === normaliserCleSkill(skill.name)
}

export async function persistQueueHistory(
  supabase: Client,
  organizationId: string,
  points: HistoryPoint[],
  aht: Record<string, number>,
  fileName: string,
): Promise<{ skills: HubSkill[]; points: HistoryPoint[]; aht: Record<string, number> }> {
  const labels = [...new Set(points.map((point) => point.skillId))]
  const [skills, activities] = await Promise.all([
    supabase.from('skills').select('id, code, name, activity_id').eq('organization_id', organizationId),
    supabase.from('activities').select('id, channel_type').eq('organization_id', organizationId).limit(1),
  ])
  if (skills.error) throw new Error(skills.error.message)
  if (activities.error) throw new Error(activities.error.message)

  let activityId = activities.data?.[0]?.id ?? null
  const channel = activities.data?.[0]?.channel_type ?? null
  if (!activityId) {
    const created = await supabase
      .from('activities')
      .insert({ organization_id: organizationId, code: 'GENERAL', name: 'Général', channel_type: 'voice' })
      .select('id')
      .single()
    if (created.error || !created.data) throw new Error(created.error?.message ?? 'Activité impossible à créer.')
    activityId = created.data.id
  }

  const known = new Map<string, HubSkill>()
  for (const label of labels) {
    const found = (skills.data ?? []).find((skill) => sameSkill(label, skill))
    if (found) {
      known.set(label, { id: found.id, code: found.code, name: found.name, channel: channel === 'voice' || channel === 'chat' || channel === 'email' || channel === 'backoffice' ? channel : null })
      continue
    }
    const code = skillCode(label)
    const inserted = await supabase
      .from('skills')
      .insert({ organization_id: organizationId, activity_id: activityId, code, name: label.slice(0, 160) })
      .select('id, code, name')
      .single()
    if (inserted.error || !inserted.data) throw new Error(inserted.error?.message ?? `Compétence « ${label} » impossible à créer.`)
    known.set(label, { id: inserted.data.id, code: inserted.data.code, name: inserted.data.name, channel: null })
  }

  const rows: Json = points.map((point) => {
    const skill = known.get(point.skillId)
    const handle = aht[point.skillId]
    return {
      skill_code: skill?.code ?? skillCode(point.skillId),
      date: point.date,
      offered_count: Math.max(0, Math.round(point.offered)),
      custom_metrics: handle != null && handle > 0 ? { dmt_sec: Math.round(handle) } : {},
    }
  })
  const batch = rows as Json[]
  for (let index = 0; index < batch.length; index += 2000) {
    await submitIngest(supabase, {
      organizationId,
      grain: 'queue_daily',
      rows: batch.slice(index, index + 2000) as Json,
      deduplicateStateTimes: false,
      sourceType: 'csv',
      fileName,
    })
  }

  return {
    skills: [...known.values()],
    points: points.map((point) => ({ ...point, skillId: known.get(point.skillId)?.id ?? point.skillId })),
    aht: Object.fromEntries(
      Object.entries(aht).map(([label, value]) => [known.get(label)?.id ?? label, value]),
    ),
  }
}
