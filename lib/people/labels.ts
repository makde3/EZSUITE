import type { AgentStatus } from '@/types/database'

export const STATUS_LABEL: Record<AgentStatus, string> = {
  active: 'Actif',
  onboarding: 'Intégration',
  inactive: 'Inactif',
}

export const ABSENCE_TYPES = ['CP', 'Maladie', 'Formation', 'Autre'] as const

export const controlClass =
  'h-10 w-full rounded-xl border border-line bg-card px-3 text-sm text-ink outline-none transition focus:border-accent'
