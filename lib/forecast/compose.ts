/** Fusion des séries déjà calculées par Python, identique à `composerPlans` de Flash WFM. */

export type PythonLine = { date: string; volume_prevu: number; etp_moyen_requis: number }
export type PythonSkillPlan = { plan: PythonLine[]; wape: number | null }

export function retainBest(holt: PythonSkillPlan | undefined, light: PythonSkillPlan | undefined) {
  if (!holt) return light?.plan ?? []
  if (!light) return holt.plan
  if (holt.wape == null && light.wape == null) return holt.plan
  if (holt.wape == null) return light.plan
  if (light.wape == null) return holt.plan
  return light.wape < holt.wape ? light.plan : holt.plan
}

export function consensusWeights(holtWape: number | null, lightWape: number | null) {
  if (holtWape == null || lightWape == null) return [0.5, 0.5]
  const holt = 1 / Math.max(holtWape, 0.1)
  const light = 1 / Math.max(lightWape, 0.1)
  const total = holt + light
  return [holt / total, light / total]
}

export function blendLines(holt: PythonLine[], light: PythonLine[], holtWeight: number, lightWeight: number): PythonLine[] {
  const holtByDate = new Map(holt.map((line) => [line.date, line]))
  const lightByDate = new Map(light.map((line) => [line.date, line]))
  const order = holt.map((line) => line.date)
  for (const line of light) {
    if (!holtByDate.has(line.date)) order.push(line.date)
  }
  return order.map((date) => {
    const left = holtByDate.get(date)
    const right = lightByDate.get(date)
    if (!right) return left!
    if (!left) return right
    return {
      date,
      volume_prevu: Math.max(0, Math.round(left.volume_prevu * holtWeight + right.volume_prevu * lightWeight)),
      etp_moyen_requis: Math.max(0, Math.round((left.etp_moyen_requis * holtWeight + right.etp_moyen_requis * lightWeight) * 10) / 10),
    }
  })
}

export function weightedWape(entries: { wape: number | null; volume: number }[]) {
  let sum = 0
  let weight = 0
  for (const entry of entries) {
    if (entry.wape == null || !Number.isFinite(entry.wape) || entry.volume <= 0) continue
    sum += entry.wape * entry.volume
    weight += entry.volume
  }
  if (weight <= 0) return null
  return Math.round((sum / weight) * 10) / 10
}
