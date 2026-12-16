export const ONBOARDING_MILESTONES = [
  'data_hub_imported',
  'people_configured',
  'forecast_generated',
  'plan_adjusted_exported',
] as const

export type OnboardingMilestone = (typeof ONBOARDING_MILESTONES)[number]

export type OnboardingProgress = {
  data_hub_imported: boolean
  people_configured: boolean
  forecast_generated: boolean
  plan_adjusted_exported: boolean
  guide_visible: boolean
  guide_collapsed: boolean
  active_tip: string | null
  completed_at: string | null
}

export type OnboardingTip = {
  id: string
  milestone: OnboardingMilestone
  title: string
  why: string
  target: string
  href?: string
}

export const MILESTONE_META: Record<
  OnboardingMilestone,
  { label: string; href: string; short: string }
> = {
  data_hub_imported: {
    label: 'Importer l’historique des volumes',
    short: 'Data Hub',
    href: '/dashboard/data-hub?guide=1',
  },
  people_configured: {
    label: 'Configurer les capacités People',
    short: 'People',
    href: '/dashboard/people?tab=nomenclature&guide=1',
  },
  forecast_generated: {
    label: 'Lancer une première prévision',
    short: 'Forecast',
    href: '/dashboard/wfm?guide=1',
  },
  plan_adjusted_exported: {
    label: 'Ajuster le plan et ouvrir la synthèse',
    short: 'Plan',
    href: '/dashboard/wfm?guide=plan',
  },
}

export const EMPTY_PROGRESS: OnboardingProgress = {
  data_hub_imported: false,
  people_configured: false,
  forecast_generated: false,
  plan_adjusted_exported: false,
  guide_visible: true,
  guide_collapsed: false,
  active_tip: null,
  completed_at: null,
}

export function milestoneIndex(progress: OnboardingProgress): number {
  for (let index = 0; index < ONBOARDING_MILESTONES.length; index += 1) {
    if (!progress[ONBOARDING_MILESTONES[index]]) return index
  }
  return ONBOARDING_MILESTONES.length
}

export function currentMilestone(progress: OnboardingProgress): OnboardingMilestone | null {
  const index = milestoneIndex(progress)
  return index >= ONBOARDING_MILESTONES.length ? null : ONBOARDING_MILESTONES[index]
}

export function isMilestoneUnlocked(progress: OnboardingProgress, milestone: OnboardingMilestone) {
  const target = ONBOARDING_MILESTONES.indexOf(milestone)
  for (let index = 0; index < target; index += 1) {
    if (!progress[ONBOARDING_MILESTONES[index]]) return false
  }
  return true
}

export function allMilestonesDone(progress: OnboardingProgress) {
  return ONBOARDING_MILESTONES.every((key) => progress[key])
}
