'use client'

import { Check, ChevronDown, ChevronUp, Lock, Map, X } from 'lucide-react'
import {
  MILESTONE_META,
  ONBOARDING_MILESTONES,
  allMilestonesDone,
  isMilestoneUnlocked,
} from '@/lib/onboarding/types'
import { useOnboardingOptional } from '@/components/onboarding/context'
import { cn } from '@/lib/utils'

export function OnboardingChecklist() {
  const onboarding = useOnboardingOptional()
  if (!onboarding?.ready || !onboarding.progress.guide_visible) return null
  if (allMilestonesDone(onboarding.progress) && onboarding.progress.guide_collapsed) return null

  const { progress, stepNumber, current, setCollapsed, hideGuide, continueHere, resetGuide } = onboarding
  const doneCount = ONBOARDING_MILESTONES.filter((key) => progress[key]).length

  if (progress.guide_collapsed) {
    return (
      <button
        type="button"
        onClick={() => setCollapsed(false)}
        className="fixed bottom-6 right-6 z-40 inline-flex items-center gap-2 rounded-full border border-[#E2E0D8] bg-white px-4 py-2.5 text-sm font-semibold text-[#0F2D46] shadow-lg shadow-[#0F2D46]/10"
      >
        <Map className="h-4 w-4 text-[#F4C430]" />
        Guide {doneCount}/4
        <ChevronUp className="h-4 w-4" />
      </button>
    )
  }

  return (
    <aside className="fixed bottom-6 right-6 z-40 w-[min(100vw-2rem,22rem)] rounded-2xl border border-[#E2E0D8] bg-white shadow-xl shadow-[#0F2D46]/12">
      <div className="flex items-start justify-between gap-3 border-b border-[#E2E0D8] px-4 py-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Guide pas-à-pas</p>
          <p className="text-sm font-bold text-[#0F2D46]">
            Étape {Math.min(stepNumber, 4)}/4
            {current ? ` · ${MILESTONE_META[current].short}` : ' · Terminé'}
          </p>
        </div>
        <div className="flex gap-1">
          <button type="button" aria-label="Replier" onClick={() => setCollapsed(true)} className="rounded-lg p-1.5 text-[#0F2D46] hover:bg-[#F7F6F1]">
            <ChevronDown className="h-4 w-4" />
          </button>
          <button type="button" aria-label="Masquer le guide" onClick={hideGuide} className="rounded-lg p-1.5 text-[#0F2D46] hover:bg-[#F7F6F1]">
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
      <ul className="grid gap-2 px-4 py-3">
        {ONBOARDING_MILESTONES.map((milestone, index) => {
          const done = progress[milestone]
          const unlocked = isMilestoneUnlocked(progress, milestone)
          return (
            <li
              key={milestone}
              className={cn(
                'flex items-start gap-3 rounded-xl border px-3 py-2.5 text-sm',
                done ? 'border-[#cfe8d8] bg-[#f3faf6]' : unlocked ? 'border-[#F4C430]/50 bg-[#FFF9E8]' : 'border-[#E2E0D8] bg-[#F7F6F1] opacity-70',
              )}
            >
              <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white text-[#0F2D46]">
                {done ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : unlocked ? <span className="text-[10px] font-bold">{index + 1}</span> : <Lock className="h-3 w-3 text-slate-400" />}
              </span>
              <span className={cn('leading-snug', done ? 'text-[#0F2D46]' : unlocked ? 'font-semibold text-[#0F2D46]' : 'text-slate-500')}>
                {MILESTONE_META[milestone].label}
              </span>
            </li>
          )
        })}
      </ul>
      <div className="grid gap-2 border-t border-[#E2E0D8] px-4 py-3">
        {current ? (
          <button
            type="button"
            onClick={continueHere}
            className="rounded-xl bg-[#F4C430] px-4 py-2.5 text-sm font-semibold text-[#0F2D46] hover:brightness-95"
          >
            Continuer ici
          </button>
        ) : (
          <p className="text-sm text-[#0F2D46]">Parcours terminé. Vous pouvez relancer le guide à tout moment.</p>
        )}
        <button type="button" onClick={resetGuide} className="text-xs font-semibold text-slate-500 hover:text-[#0F2D46]">
          Réinitialiser le guide
        </button>
      </div>
    </aside>
  )
}
