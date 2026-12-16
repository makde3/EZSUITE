'use client'

import { useEffect, useState } from 'react'
import { useOnboardingOptional } from '@/components/onboarding/context'

export type GuidedSpotlightProps = {
  tipId: string
  target: string
  title: string
  why: string
  active: boolean
}

export function GuidedSpotlight({ tipId, target, title, why, active }: GuidedSpotlightProps) {
  const onboarding = useOnboardingOptional()
  const [rect, setRect] = useState<DOMRect | null>(null)

  useEffect(() => {
    if (!active || !onboarding?.progress.guide_visible) {
      setRect(null)
      return
    }
    onboarding.setActiveTip(tipId)

    function measure() {
      const node = document.querySelector(`[data-onboarding="${target}"]`)
      setRect(node instanceof HTMLElement ? node.getBoundingClientRect() : null)
    }
    measure()
    const timer = window.setInterval(measure, 500)
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
    }
  }, [active, onboarding, target, tipId])

  if (!active || !onboarding?.progress.guide_visible || onboarding.progress.guide_collapsed) return null

  const cardTop = rect ? Math.min(window.innerHeight - 180, Math.max(16, rect.bottom + 12)) : 96
  const cardLeft = rect ? Math.min(window.innerWidth - 340, Math.max(16, rect.left)) : 24

  return (
    <div className="pointer-events-none fixed inset-0 z-[45]">
      {rect ? (
        <div
          className="absolute rounded-2xl ring-2 ring-[#F4C430] ring-offset-4 ring-offset-[#F7F6F1]"
          style={{
            top: rect.top - 4,
            left: rect.left - 4,
            width: rect.width + 8,
            height: rect.height + 8,
          }}
        />
      ) : null}
      <div
        className="pointer-events-auto absolute w-[min(100vw-2rem,20rem)] rounded-2xl border border-[#E2E0D8] bg-white p-4 shadow-xl shadow-[#0F2D46]/15"
        style={{ top: cardTop, left: cardLeft }}
      >
        <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Astuce guidée</p>
        <h3 className="mt-1 font-display text-base font-bold text-[#0F2D46]">{title}</h3>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">{why}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onboarding.skipTip()}
            className="rounded-lg border border-[#E2E0D8] px-3 py-1.5 text-xs font-semibold text-[#0F2D46]"
          >
            Passer cette astuce
          </button>
          <button
            type="button"
            onClick={() => onboarding.hideGuide()}
            className="rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-500 hover:text-[#0F2D46]"
          >
            Quitter le guide
          </button>
        </div>
      </div>
    </div>
  )
}
