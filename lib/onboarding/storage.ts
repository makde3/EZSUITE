import type { SupabaseClient } from '@supabase/supabase-js'
import {
  EMPTY_PROGRESS,
  allMilestonesDone,
  type OnboardingProgress,
} from '@/lib/onboarding/types'
import type { Database } from '@/types/database'

function storageKey(userId: string, organizationId: string) {
  return `ez-onboarding:${userId}:${organizationId}`
}

function asProgress(value: unknown): OnboardingProgress {
  if (!value || typeof value !== 'object') return { ...EMPTY_PROGRESS }
  const row = value as Partial<OnboardingProgress>
  return {
    data_hub_imported: Boolean(row.data_hub_imported),
    people_configured: Boolean(row.people_configured),
    forecast_generated: Boolean(row.forecast_generated),
    plan_adjusted_exported: Boolean(row.plan_adjusted_exported),
    guide_visible: row.guide_visible !== false,
    guide_collapsed: Boolean(row.guide_collapsed),
    active_tip: typeof row.active_tip === 'string' ? row.active_tip : null,
    completed_at: typeof row.completed_at === 'string' ? row.completed_at : null,
  }
}

export function readLocalProgress(userId: string, organizationId: string): OnboardingProgress | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(storageKey(userId, organizationId))
    if (!raw) return null
    return asProgress(JSON.parse(raw) as unknown)
  } catch {
    return null
  }
}

export function writeLocalProgress(userId: string, organizationId: string, progress: OnboardingProgress) {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(storageKey(userId, organizationId), JSON.stringify(progress))
  } catch {
    // Quota ou mode privé : la session conserve l’état en mémoire.
  }
}

export async function loadOnboardingProgress(
  client: SupabaseClient<Database> | null,
  userId: string,
  organizationId: string,
): Promise<{ progress: OnboardingProgress; remoteReady: boolean }> {
  const local = readLocalProgress(userId, organizationId) ?? { ...EMPTY_PROGRESS }
  if (!client) return { progress: local, remoteReady: false }

  const { data, error } = await client
    .from('user_onboarding')
    .select(
      'data_hub_imported, people_configured, forecast_generated, plan_adjusted_exported, guide_visible, guide_collapsed, active_tip, completed_at',
    )
    .eq('user_id', userId)
    .eq('organization_id', organizationId)
    .maybeSingle()

  if (error) {
    // Table absente ou RLS : on reste sur localStorage.
    return { progress: local, remoteReady: false }
  }

  if (!data) return { progress: local, remoteReady: true }

  const remote = asProgress(data)
  writeLocalProgress(userId, organizationId, remote)
  return { progress: remote, remoteReady: true }
}

export async function saveOnboardingProgress(
  client: SupabaseClient<Database> | null,
  userId: string,
  organizationId: string,
  progress: OnboardingProgress,
  remoteReady: boolean,
): Promise<boolean> {
  const next = {
    ...progress,
    completed_at: allMilestonesDone(progress)
      ? progress.completed_at ?? new Date().toISOString()
      : null,
  }
  writeLocalProgress(userId, organizationId, next)
  if (!client || !remoteReady) return false

  const { error } = await client.from('user_onboarding').upsert(
    {
      user_id: userId,
      organization_id: organizationId,
      data_hub_imported: next.data_hub_imported,
      people_configured: next.people_configured,
      forecast_generated: next.forecast_generated,
      plan_adjusted_exported: next.plan_adjusted_exported,
      guide_visible: next.guide_visible,
      guide_collapsed: next.guide_collapsed,
      active_tip: next.active_tip,
      completed_at: next.completed_at,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id,organization_id' },
  )

  return !error
}

export async function countQueueFacts(
  client: SupabaseClient<Database> | null,
  organizationId: string,
): Promise<number> {
  if (!client) return 0
  const { count, error } = await client
    .from('fact_queue_daily')
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', organizationId)
  if (error) return 0
  return count ?? 0
}
