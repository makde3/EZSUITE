'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useDashboard } from '@/components/dashboard/context'
import { getBrowserSupabase } from '@/lib/supabase/browser'
import {
  countQueueFacts,
  loadOnboardingProgress,
  saveOnboardingProgress,
} from '@/lib/onboarding/storage'
import {
  EMPTY_PROGRESS,
  MILESTONE_META,
  ONBOARDING_MILESTONES,
  allMilestonesDone,
  currentMilestone,
  isMilestoneUnlocked,
  milestoneIndex,
  type OnboardingMilestone,
  type OnboardingProgress,
} from '@/lib/onboarding/types'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'

type OnboardingContextValue = {
  ready: boolean
  progress: OnboardingProgress
  hubEmpty: boolean
  current: OnboardingMilestone | null
  stepNumber: number
  completeMilestone: (milestone: OnboardingMilestone) => void
  openGuide: () => void
  hideGuide: () => void
  resetGuide: () => void
  setCollapsed: (collapsed: boolean) => void
  setActiveTip: (tip: string | null) => void
  continueHere: () => void
  skipTip: () => void
}

const OnboardingContext = createContext<OnboardingContextValue | null>(null)

export function useOnboarding() {
  const value = useContext(OnboardingContext)
  if (!value) throw new Error('Le guide d’onboarding est absent.')
  return value
}

export function useOnboardingOptional() {
  return useContext(OnboardingContext)
}

export function OnboardingProvider({ children }: { children: ReactNode }) {
  const { membership } = useDashboard()
  const router = useRouter()
  const pathname = usePathname()
  const [supabase, setSupabase] = useState<SupabaseClient<Database> | null>(null)
  const [userId, setUserId] = useState<string | null>(null)
  const [progress, setProgress] = useState<OnboardingProgress>({ ...EMPTY_PROGRESS })
  const [hubEmpty, setHubEmpty] = useState(true)
  const [ready, setReady] = useState(false)
  const remoteReady = useRef(false)
  const orgId = membership.organizationId

  const persist = useCallback(
    async (next: OnboardingProgress) => {
      setProgress(next)
      if (!userId) return
      await saveOnboardingProgress(supabase, userId, orgId, next, remoteReady.current)
    },
    [orgId, supabase, userId],
  )

  useEffect(() => {
    const client = getBrowserSupabase()
    setSupabase(client)
    let cancelled = false
    void (async () => {
      if (!client) {
        if (!cancelled) {
          setUserId('local')
          setProgress({ ...EMPTY_PROGRESS })
          setReady(true)
        }
        return
      }
      const { data } = await client.auth.getUser()
      if (cancelled) return
      const id = data.user?.id ?? 'local'
      setUserId(id)
      const facts = await countQueueFacts(client, orgId)
      if (cancelled) return
      setHubEmpty(facts === 0)
      const loaded = await loadOnboardingProgress(client, id, orgId)
      if (cancelled) return
      remoteReady.current = loaded.remoteReady
      let next = loaded.progress
      if (facts > 0 && !next.data_hub_imported) {
        next = { ...next, data_hub_imported: true }
      }
      // Nouveau compte (hub vide) : ouvrir le guide automatiquement.
      if (facts === 0 && !allMilestonesDone(next)) {
        next = { ...next, guide_visible: true }
      } else if (facts > 0 && !loaded.progress.guide_visible && !allMilestonesDone(next)) {
        // Compte déjà alimenté : pas d’auto-ouverture, le bouton sidebar reste dispo.
        next = { ...next, guide_visible: false }
      }
      setProgress(next)
      await saveOnboardingProgress(client, id, orgId, next, loaded.remoteReady)
      setReady(true)
    })()
    return () => {
      cancelled = true
    }
  }, [orgId])

  const completeMilestone = useCallback(
    (milestone: OnboardingMilestone) => {
      if (progress[milestone]) return
      if (!isMilestoneUnlocked(progress, milestone)) return
      const next: OnboardingProgress = {
        ...progress,
        [milestone]: true,
        active_tip: null,
      }
      if (allMilestonesDone(next)) {
        next.completed_at = new Date().toISOString()
        next.guide_collapsed = true
      }
      void persist(next)
    },
    [persist, progress],
  )

  const openGuide = useCallback(() => {
    void persist({ ...progress, guide_visible: true, guide_collapsed: false })
    const milestone = currentMilestone(progress)
    if (milestone) router.push(MILESTONE_META[milestone].href)
  }, [persist, progress, router])

  const hideGuide = useCallback(() => {
    void persist({ ...progress, guide_visible: false, active_tip: null })
  }, [persist, progress])

  const resetGuide = useCallback(() => {
    const next: OnboardingProgress = {
      ...EMPTY_PROGRESS,
      data_hub_imported: !hubEmpty,
      guide_visible: true,
      guide_collapsed: false,
    }
    void persist(next)
    router.push(MILESTONE_META[next.data_hub_imported ? 'people_configured' : 'data_hub_imported'].href)
  }, [hubEmpty, persist, router])

  const setCollapsed = useCallback(
    (collapsed: boolean) => {
      void persist({ ...progress, guide_collapsed: collapsed })
    },
    [persist, progress],
  )

  const setActiveTip = useCallback(
    (tip: string | null) => {
      if (progress.active_tip === tip) return
      void persist({ ...progress, active_tip: tip })
    },
    [persist, progress],
  )

  const continueHere = useCallback(() => {
    const milestone = currentMilestone(progress)
    if (!milestone) {
      void persist({ ...progress, guide_collapsed: true })
      return
    }
    void persist({ ...progress, guide_visible: true, guide_collapsed: false })
    const href = MILESTONE_META[milestone].href
    if (!pathname.startsWith(href.split('?')[0])) router.push(href)
  }, [pathname, persist, progress, router])

  const skipTip = useCallback(() => {
    void persist({ ...progress, active_tip: null })
  }, [persist, progress])

  const value = useMemo<OnboardingContextValue>(
    () => ({
      ready,
      progress,
      hubEmpty,
      current: currentMilestone(progress),
      stepNumber: Math.min(milestoneIndex(progress) + 1, ONBOARDING_MILESTONES.length),
      completeMilestone,
      openGuide,
      hideGuide,
      resetGuide,
      setCollapsed,
      setActiveTip,
      continueHere,
      skipTip,
    }),
    [
      ready,
      progress,
      hubEmpty,
      completeMilestone,
      openGuide,
      hideGuide,
      resetGuide,
      setCollapsed,
      setActiveTip,
      continueHere,
      skipTip,
    ],
  )

  return <OnboardingContext.Provider value={value}>{children}</OnboardingContext.Provider>
}
