export type CoverageTone = 'critique' | 'tension' | 'optimal' | 'vide'

export function coveragePercent(planned: number, required: number) {
  if (!(required > 0) || !Number.isFinite(planned)) return null
  return (planned / required) * 100
}

export function coverageTone(percent: number | null): CoverageTone {
  if (percent == null || !Number.isFinite(percent)) return 'vide'
  if (percent < 85) return 'critique'
  if (percent < 95) return 'tension'
  return 'optimal'
}

export function coverageLabel(percent: number | null) {
  const tone = coverageTone(percent)
  if (tone === 'critique') return 'Critique < 85 %'
  if (tone === 'tension') return 'Tension 85–95 %'
  if (tone === 'optimal') return 'Optimal ≥ 95 %'
  return 'Sans charge'
}

export function verdict(percent: number | null) {
  if (percent == null) return 'La couverture ne peut pas être calculée : le besoin ETP est nul sur la période.'
  if (percent < 85) return 'Couverture critique : la capacité nette ne tient pas le besoin. Renforcer les effectifs ou réduire la charge.'
  if (percent < 95) return 'Couverture en tension : la marge est étroite. Surveiller les pics et les fériés travaillés.'
  return 'Couverture optimale : la capacité nette absorbe le besoin prévu.'
}

export function coverageClass(percent: number | null) {
  const tone = coverageTone(percent)
  if (tone === 'critique') return 'bg-rose-50 text-rose-700'
  if (tone === 'tension') return 'bg-amber-50 text-amber-700'
  if (tone === 'optimal') return 'bg-emerald-50 text-emerald-700'
  return 'bg-[#F7F6F1] text-slate-500'
}
