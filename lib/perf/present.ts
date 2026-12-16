import type { KpiDirection, KpiUnit } from '@/types/database'
import { STATUS_LABEL, type KpiStatus } from '@/lib/perf/engine'

export const PACKS = [
  {
    id: 'voice',
    name: 'Pack Plateau Téléphonique',
    targets: {
      voice_sla: 80,
      voice_answer_rate: 95,
      voice_abandon_rate: 5,
      voice_aht: 300,
      voice_asa: 20,
      voice_occupancy: 85,
      csat: 4.2,
      absenteeism_rate: 5,
    },
  },
  {
    id: 'omni',
    name: 'Pack Support Omnicanal',
    targets: {
      voice_sla: 80,
      voice_aht: 300,
      chat_frt: 60,
      chat_session_aht: 480,
      mail_backlog: 50,
      csat: 4.2,
      fcr_rate: 75,
    },
  },
  {
    id: 'backoffice',
    name: 'Pack Back-Office / Ticketing',
    targets: {
      mail_backlog: 40,
      mail_resolution_time: 86400,
      mail_reopen_rate: 8,
      mail_handled_volume: 100,
      qa_score: 80,
      fcr_rate: 70,
      productivity_per_hour: 4,
    },
  },
] as const

export function formatKpiValue(value: number | null, unit: KpiUnit | string) {
  if (value == null || !Number.isFinite(value)) return '—'
  if (unit === 'percent') {
    return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(value)} %`
  }
  if (unit === 'seconds') {
    const total = Math.max(0, Math.round(value))
    const hours = Math.floor(total / 3600)
    const minutes = Math.floor((total % 3600) / 60)
    const seconds = total % 60
    if (hours > 0) return `${hours} h ${String(minutes).padStart(2, '0')} min`
    return `${minutes}:${String(seconds).padStart(2, '0')}`
  }
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: unit === 'score' ? 2 : 1 }).format(value)
}

export function formatDelta(ratio: number | null) {
  if (ratio == null || !Number.isFinite(ratio)) return '—'
  const points = ratio * 100
  const sign = points > 0 ? '+' : ''
  return `${sign}${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(points)} %`
}

export function statusClass(status: KpiStatus | null) {
  if (status === 'on_target') return 'bg-emerald-50 text-emerald-700'
  if (status === 'warning') return 'bg-amber-50 text-amber-700'
  if (status === 'off_target') return 'bg-rose-50 text-rose-700'
  return 'bg-[#F7F6F1] text-slate-500'
}

export type NarrativeRow = {
  name: string
  valueLabel: string
  targetLabel: string
  status: KpiStatus | null
  direction: KpiDirection
}

export function buildNarrative(scope: string, periodLabel: string, rows: NarrativeRow[]) {
  const scored = rows.filter((row) => row.status)
  const onTarget = scored.filter((row) => row.status === 'on_target')
  const warning = scored.filter((row) => row.status === 'warning')
  const offTarget = scored.filter((row) => row.status === 'off_target')
  const subject = `[${scope}] Point Perf — Période : ${onTarget.length}/${scored.length || rows.length} objectifs atteints`
  const line = (row: NarrativeRow) =>
    `${row.name} : ${row.valueLabel} (cible ${row.targetLabel}, ${row.status ? STATUS_LABEL[row.status] : 'sans cible'})`
  const essentiel = scored.length
    ? `${onTarget.length} objectif${onTarget.length > 1 ? 's' : ''} tenu${onTarget.length > 1 ? 's' : ''}, ${warning.length} en vigilance, ${offTarget.length} hors objectif sur ${periodLabel}.`
    : `Aucun objectif chiffré sur ${periodLabel}.`
  const aTraiter = [...offTarget, ...warning].map(line)
  const pointsForts = onTarget.map(line)
  const body = [
    subject,
    '',
    'L’essentiel',
    essentiel,
    '',
    'À traiter',
    aTraiter.length ? aTraiter.map((item) => `- ${item}`).join('\n') : '- Rien de prioritaire.',
    '',
    'Points forts',
    pointsForts.length ? pointsForts.map((item) => `- ${item}`).join('\n') : '- Pas encore de point fort chiffré.',
  ].join('\n')
  const flash = [
    `${scope} · ${periodLabel}`,
    `${onTarget.length}/${scored.length || rows.length} objectifs atteints`,
    offTarget.length ? `Alertes : ${offTarget.map((row) => row.name).join(', ')}` : 'Aucune alerte prioritaire',
    onTarget.length ? `Solide : ${onTarget.map((row) => row.name).join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('\n')
  return { subject, essentiel, aTraiter, pointsForts, body, flash }
}
