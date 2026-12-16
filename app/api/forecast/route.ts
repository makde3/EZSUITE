import { NextResponse } from 'next/server'
import { blendLines, consensusWeights, retainBest, weightedWape, type PythonLine, type PythonSkillPlan } from '@/lib/forecast/compose'
import { createServerSupabase } from '@/lib/supabase/server'

export const maxDuration = 60

const MODELS = ['Auto', 'Moyenne mobile', 'Holt-Winters', 'LightGBM', 'Hybride'] as const
type PythonModel = (typeof MODELS)[number]
const TIMEOUT_MS = 60_000

type ErlangPayload = {
  volume_horaire: number
  aht: number
  sla_cible: number
  temps_cible: number
  shrinkage: number
  heures_ouverture: number
  type_flux: 'chaud' | 'froid'
  backlog: number
  delai_sla_jours: number
  taux_occupation: number
  heures_travaillees: number | null
}

type SeriesInput = {
  skill: string
  donnees: { date: string; volume: number; file?: string }[]
  parametres_erlang: ErlangPayload
}

type UpstreamPlan = { statut?: string; message?: string; plan?: { date?: string; volume_prevu?: number; etp_moyen_requis?: number }[]; wape?: number | null; detail?: unknown }

function flashBaseUrl() {
  const raw = process.env.FLASHWFM_API_URL?.trim() || 'https://flash-wfm-api.onrender.com'
  return raw.replace(/\/$/, '')
}

function isModel(value: unknown): value is PythonModel {
  return typeof value === 'string' && (MODELS as readonly string[]).includes(value)
}

function toIso(value: string) {
  const french = value.match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
  if (french) return `${french[3]}-${french[2]}-${french[1]}`
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10)
  return null
}

function detailText(detail: unknown) {
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    return detail
      .map((item) => (item && typeof item === 'object' && 'msg' in item ? String(item.msg) : ''))
      .filter(Boolean)
      .join(' ')
  }
  return ''
}

async function callPython(base: string, serviceKey: string, body: Record<string, unknown>) {
  const response = await fetch(`${base}/prevision_plan`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Internal-Service-Key': serviceKey,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const payload = (await response.json().catch(() => null)) as UpstreamPlan | null
  if (!response.ok) {
    const message = detailText(payload?.detail) || payload?.message || `Le moteur Python a répondu ${response.status}.`
    throw Object.assign(new Error(message), { status: response.status })
  }
  if (!payload || payload.statut !== 'succès' || !Array.isArray(payload.plan)) {
    throw Object.assign(new Error(payload?.message || 'Le moteur Python n’a pas renvoyé de plan.'), { status: 502 })
  }
  const plan: PythonLine[] = []
  for (const line of payload.plan) {
    const date = toIso(String(line.date ?? ''))
    const volume = Number(line.volume_prevu)
    const etp = Number(line.etp_moyen_requis)
    if (!date || !Number.isFinite(volume) || !Number.isFinite(etp)) continue
    plan.push({ date, volume_prevu: volume, etp_moyen_requis: etp })
  }
  return {
    plan,
    wape: typeof payload.wape === 'number' && Number.isFinite(payload.wape) ? payload.wape : null,
    message: payload.message ?? '',
  }
}

function requestBody(serie: SeriesInput, modele: string, months: number) {
  const params = serie.parametres_erlang
  return {
    modele,
    horizon: 'court_terme',
    nb_mois: months,
    donnees: serie.donnees.map((row) => ({ date: row.date, volume: row.volume, file: serie.skill })),
    parametres_erlang: params,
    skill: serie.skill,
    skill_configs: {
      [serie.skill]: {
        dmt: params.aht,
        sla: params.sla_cible,
        delai_cible: params.temps_cible,
        shrinkage: params.shrinkage,
        occupation: params.taux_occupation,
        amplitude: params.heures_ouverture,
        backlog: params.backlog,
        delai_traitement: params.delai_sla_jours * 24,
        heures_travaillees: params.heures_travaillees,
      },
    },
    evaluer_wape: true,
  }
}

async function plansFor(base: string, serviceKey: string, series: SeriesInput[], modele: string, months: number) {
  const rows = await Promise.all(series.map(async (serie) => {
    const result = await callPython(base, serviceKey, requestBody(serie, modele, months))
    return [serie.skill, { plan: result.plan, wape: result.wape, message: result.message }] as const
  }))
  return Object.fromEntries(rows)
}

function volumeOf(plan: PythonLine[]) {
  return plan.reduce((sum, line) => sum + line.volume_prevu, 0)
}

export async function POST(request: Request) {
  const supabase = await createServerSupabase()
  if (!supabase) return NextResponse.json({ error: 'Supabase n’est pas configuré.' }, { status: 503 })
  const { data: userData, error: userError } = await supabase.auth.getUser()
  if (userError || !userData.user) return NextResponse.json({ error: 'Session absente.' }, { status: 401 })

  const serviceKey = process.env.FLASHWFM_INTERNAL_KEY?.trim()
  if (!serviceKey) {
    return NextResponse.json({ error: 'La clé interne serveur FLASHWFM_INTERNAL_KEY n’est pas configurée.' }, { status: 503 })
  }
  const base = flashBaseUrl()

  let body: { modele?: unknown; nb_mois?: unknown; series?: SeriesInput[] }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Requête illisible.' }, { status: 400 })
  }
  if (!isModel(body.modele)) return NextResponse.json({ error: 'Modèle inconnu.' }, { status: 400 })
  const months = body.nb_mois
  if (months !== 1 && months !== 3 && months !== 6 && months !== 12) {
    return NextResponse.json({ error: 'Horizon invalide.' }, { status: 400 })
  }
  const series = Array.isArray(body.series) ? body.series.filter((serie) => serie && serie.skill && Array.isArray(serie.donnees) && serie.donnees.length > 0) : []
  if (series.length === 0) return NextResponse.json({ error: 'Aucune série à prévoir.' }, { status: 400 })

  try {
    const targets: PythonModel[] = body.modele === 'Auto' || body.modele === 'Hybride' ? ['Holt-Winters', 'LightGBM'] : [body.modele]
    const packets = Object.fromEntries(
      await Promise.all(targets.map(async (modele) => [modele, await plansFor(base, serviceKey, series, modele, months)] as const)),
    ) as Partial<Record<PythonModel, Record<string, PythonSkillPlan & { message: string }>>>

    const plans = series.map((serie) => {
      const holt = packets['Holt-Winters']?.[serie.skill]
      const light = packets.LightGBM?.[serie.skill]
      const direct = packets[body.modele as PythonModel]?.[serie.skill]
      let lignes: PythonLine[] = []
      let wape: number | null = null
      if (body.modele === 'Auto') {
        lignes = retainBest(holt, light)
        const chosen = lignes === light?.plan ? light : holt
        wape = chosen?.wape ?? null
      } else if (body.modele === 'Hybride') {
        const [holtWeight, lightWeight] = consensusWeights(holt?.wape ?? null, light?.wape ?? null)
        lignes = blendLines(holt?.plan ?? [], light?.plan ?? [], holtWeight, lightWeight)
        wape = weightedWape([
          { wape: holt?.wape ?? null, volume: volumeOf(holt?.plan ?? []) },
          { wape: light?.wape ?? null, volume: volumeOf(light?.plan ?? []) },
        ])
      } else if (direct) {
        lignes = direct.plan
        wape = direct.wape
      }
      return { skill: serie.skill, wape, lignes }
    })

    const wape = Object.fromEntries(
      targets.map((modele) => [
        modele,
        weightedWape(
          series.map((serie) => {
            const packet = packets[modele]?.[serie.skill]
            return { wape: packet?.wape ?? null, volume: volumeOf(packet?.plan ?? []) }
          }),
        ),
      ]),
    )

    const message = packets[targets[0]]?.[series[0].skill]?.message ?? 'Plan généré par le moteur Python.'
    return NextResponse.json({
      statut: 'succès',
      message,
      retenu: body.modele,
      wape,
      plans,
    })
  } catch (caught) {
    const status = caught && typeof caught === 'object' && 'status' in caught && typeof caught.status === 'number' ? caught.status : 502
    const message = caught instanceof Error ? caught.message : 'Le moteur Python est injoignable.'
    if (caught instanceof Error && caught.name === 'TimeoutError') {
      return NextResponse.json({ error: 'Le moteur Python n’a pas répondu dans la minute. Relancez le calcul : Render peut être en cours de réveil.' }, { status: 504 })
    }
    if (status === 401 || status === 403) {
      return NextResponse.json({ error: 'Le moteur Flash WFM a refusé la clé interne.' }, { status })
    }
    return NextResponse.json({ error: message }, { status: status === 403 ? 403 : status >= 400 ? status : 502 })
  }
}
