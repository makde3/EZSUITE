import type { SupabaseClient } from '@supabase/supabase-js'
import type { ActivityChannel, Database } from '@/types/database'

export const ACTIVITY_CHANNELS: { id: ActivityChannel; label: string; code: string }[] = [
  { id: 'voice', label: 'Voix', code: 'hub-voix' },
  { id: 'chat', label: 'Chat', code: 'hub-chat' },
  { id: 'email', label: 'Mail', code: 'hub-mail' },
  { id: 'backoffice', label: 'Back-office', code: 'hub-backoffice' },
]

export async function createMissingSkills(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  items: { code: string; channel: ActivityChannel }[],
) {
  const { data: activities, error } = await supabase
    .from('activities')
    .select('id, channel_type, is_active')
    .eq('organization_id', organizationId)

  if (error) throw new Error(error.message)

  const activityIds = new Map<ActivityChannel, string>()
  const channels = [...new Set(items.map((item) => item.channel))]

  for (const channel of channels) {
    const existing =
      activities?.find((activity) => activity.channel_type === channel && activity.is_active) ??
      activities?.find((activity) => activity.channel_type === channel)

    if (existing) {
      activityIds.set(channel, existing.id)
      continue
    }

    const meta = ACTIVITY_CHANNELS.find((item) => item.id === channel)
    if (!meta) throw new Error('Canal inconnu')

    const { data, error: insertError } = await supabase
      .from('activities')
      .insert({
        organization_id: organizationId,
        code: meta.code,
        name: meta.label,
        channel_type: channel,
      })
      .select('id')
      .single()

    if (insertError) throw new Error(insertError.message)
    activityIds.set(channel, data.id)
  }

  for (const item of items) {
    const activityId = activityIds.get(item.channel)
    if (!activityId) throw new Error(`Canal manquant pour ${item.code}`)

    const { error: skillError } = await supabase.from('skills').insert({
      organization_id: organizationId,
      activity_id: activityId,
      code: item.code,
      name: item.code,
    })

    if (skillError) throw new Error(skillError.message)
  }
}
