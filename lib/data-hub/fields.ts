import type { ImportGrain } from '@/types/database'

export const GRAIN_OPTIONS: { id: ImportGrain; label: string; detail: string }[] = [
  {
    id: 'agent_daily',
    label: 'Agent × Jour × Skill',
    detail: 'Un compteur par agent, par compétence et par jour.',
  },
  {
    id: 'queue_daily',
    label: 'Flux Global Skill × Jour',
    detail: 'Les volumes de file, sans découpage par agent.',
  },
]

export type FieldKind = 'text' | 'date' | 'int' | 'decimal'

export type HubField = {
  key: string
  label: string
  required: boolean
  kind: FieldKind
  grains: ImportGrain[]
  aliases: string[]
}

export const HUB_FIELDS: HubField[] = [
  {
    key: 'employee_code',
    label: 'Code agent',
    required: true,
    kind: 'text',
    grains: ['agent_daily'],
    aliases: ['matricule', 'code_agent', 'agent', 'employee', 'login'],
  },
  {
    key: 'full_name',
    label: 'Nom',
    required: false,
    kind: 'text',
    grains: ['agent_daily'],
    aliases: ['nom', 'nom_agent', 'nom_complet', 'name', 'agent_name'],
  },
  {
    key: 'skill_code',
    label: 'Code compétence',
    required: true,
    kind: 'text',
    grains: ['agent_daily', 'queue_daily'],
    aliases: ['competence', 'skill', 'code_skill', 'queue', 'flux'],
  },
  {
    key: 'date',
    label: 'Date',
    required: true,
    kind: 'date',
    grains: ['agent_daily', 'queue_daily'],
    aliases: ['jour', 'day', 'date_jour'],
  },
  {
    key: 'handled_count',
    label: 'Contacts traités',
    required: false,
    kind: 'int',
    grains: ['agent_daily', 'queue_daily'],
    aliases: ['traites', 'handled', 'contacts'],
  },
  {
    key: 'talk_time_sec',
    label: 'Communication (s)',
    required: false,
    kind: 'int',
    grains: ['agent_daily'],
    aliases: ['talk', 'temps_com', 'temps_communication', 'communication'],
  },
  {
    key: 'hold_time_sec',
    label: 'Garde (s)',
    required: false,
    kind: 'int',
    grains: ['agent_daily'],
    aliases: ['hold', 'garde', 'temps_garde'],
  },
  {
    key: 'acw_time_sec',
    label: 'Après-appel (s)',
    required: false,
    kind: 'int',
    grains: ['agent_daily'],
    aliases: ['acw', 'temps_acw', 'apres_appel', 'wrap'],
  },
  {
    key: 'logged_time_sec',
    label: 'Temps loggé (s)',
    required: false,
    kind: 'int',
    grains: ['agent_daily'],
    aliases: ['logged', 'temps_logge', 'login_time', 'logge'],
  },
  {
    key: 'available_time_sec',
    label: 'Temps disponible (s)',
    required: false,
    kind: 'int',
    grains: ['agent_daily'],
    aliases: ['available', 'temps_dispo', 'disponible', 'dispo'],
  },
  {
    key: 'aux_time_sec',
    label: 'Temps auxiliaire (s)',
    required: false,
    kind: 'int',
    grains: ['agent_daily'],
    aliases: ['aux', 'temps_aux', 'auxiliaire'],
  },
  {
    key: 'transfers_count',
    label: 'Transferts',
    required: false,
    kind: 'int',
    grains: ['agent_daily'],
    aliases: ['transfers', 'transferts'],
  },
  {
    key: 'fcr_count',
    label: 'Résolus au 1er contact',
    required: false,
    kind: 'int',
    grains: ['agent_daily'],
    aliases: ['fcr'],
  },
  {
    key: 'csat_score_sum',
    label: 'Somme CSAT',
    required: false,
    kind: 'decimal',
    grains: ['agent_daily'],
    aliases: ['csat', 'csat_sum', 'somme_csat', 'csat_somme'],
  },
  {
    key: 'csat_responses_count',
    label: 'Réponses CSAT',
    required: false,
    kind: 'int',
    grains: ['agent_daily'],
    aliases: ['csat_reponses', 'csat_count', 'nb_csat', 'nb_reponses_csat'],
  },
  {
    key: 'qa_score_sum',
    label: 'Somme qualité',
    required: false,
    kind: 'decimal',
    grains: ['agent_daily'],
    aliases: ['qa', 'qualite'],
  },
  {
    key: 'qa_eval_count',
    label: 'Évaluations qualité',
    required: false,
    kind: 'int',
    grains: ['agent_daily'],
    aliases: ['qa_count', 'evaluations'],
  },
  {
    key: 'offered_count',
    label: 'Contacts offerts',
    required: false,
    kind: 'int',
    grains: ['queue_daily'],
    aliases: ['offerts', 'offered', 'presentes'],
  },
  {
    key: 'abandoned_count',
    label: 'Abandons',
    required: false,
    kind: 'int',
    grains: ['queue_daily'],
    aliases: ['abandons', 'abandoned'],
  },
  {
    key: 'sla_answered_count',
    label: 'Répondus dans le seuil',
    required: false,
    kind: 'int',
    grains: ['queue_daily'],
    aliases: ['sla', 'dans_le_seuil', 'sla_answered'],
  },
  {
    key: 'sla_threshold_sec',
    label: 'Seuil SLA (s)',
    required: false,
    kind: 'int',
    grains: ['queue_daily'],
    aliases: ['seuil', 'sla_threshold', 'threshold'],
  },
  {
    key: 'wait_time_total_sec',
    label: 'Attente totale (s)',
    required: false,
    kind: 'int',
    grains: ['queue_daily'],
    aliases: ['attente', 'wait', 'temps_attente'],
  },
  {
    key: 'backlog_count',
    label: 'Backlog',
    required: false,
    kind: 'int',
    grains: ['queue_daily'],
    aliases: ['backlog', 'stock'],
  },
  {
    key: 'reopened_count',
    label: 'Réouvertures',
    required: false,
    kind: 'int',
    grains: ['queue_daily'],
    aliases: ['reopened', 'reouvertures', 'reouverture'],
  },
]

export function fieldsFor(grain: ImportGrain) {
  return HUB_FIELDS.filter((field) => field.grains.includes(grain))
}

export function measureFields(grain: ImportGrain) {
  return fieldsFor(grain).filter((field) => field.kind === 'int' || field.kind === 'decimal')
}

export function normalizeHeader(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

export function autoMap(headers: string[], grain: ImportGrain) {
  const mapping: Record<string, string> = {}
  const used = new Set<string>()

  for (const field of fieldsFor(grain)) {
    const aliases = new Set([field.key, ...field.aliases].map(normalizeHeader))
    const header = headers.find((item) => {
      if (used.has(item)) return false
      const normalized = normalizeHeader(item)
      return aliases.has(normalized) || aliases.has(normalized.replace(/_sec$/, ''))
    })
    if (!header) continue
    mapping[field.key] = header
    used.add(header)
  }

  return mapping
}

export function isIsoDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

export function todayIso() {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}
