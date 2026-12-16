'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Loader2, RotateCcw } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { PlanChart } from '@/components/wfm/plan-chart'
import { GuidedSpotlight } from '@/components/onboarding/guided-spotlight'
import { useOnboardingOptional } from '@/components/onboarding/context'
import { useDashboard } from '@/components/dashboard/context'
import { getBrowserSupabase } from '@/lib/supabase/browser'
import { coverageClass, coverageLabel, verdict } from '@/lib/forecast/coverage'
import { todayIso } from '@/lib/people/dates'
import { ajusterLigne, periodesAjustables, pourcentageLu, pourcentagePeriode, saisiePourcentageValide } from '@/lib/forecast/flash/ajustements'
import { exporterSyntheseExcel, exporterSynthesePptx, type DossierSynthese, type IdSynthese } from '@/lib/forecast/flash/exportSynthese'
import { estChomeParDefaut, ferieDuJour } from '@/lib/forecast/flash/feries'
import { consoliderPlans } from '@/lib/forecast/flash/skills'
import { pointsLectureGraphique, presenterPlan } from '@/lib/forecast/flash/vuePlan'
import type { PlanLigne } from '@/lib/forecast/flash/wizard'
import {
  coverageRatio,
  mondayIndex,
  sumByDate,
  type EventAdjustment,
  type HolidayMark,
  type HorizonMonths,
  type HistoryPoint,
  type PlanDay,
  type PlanGrain,
  type QueueParam,
} from '@/lib/wfm/engine'
import { loadHubHistory, loadPeoplePlan, loadScenario, saveScenario, type HubSkill, type PeoplePlan } from '@/lib/wfm/load'
import { persistQueueHistory } from '@/lib/wfm/persist-history'
import {
  buildSample,
  downloadHistoryTemplate,
  downloadPlannedTemplate,
  historyFromSheet,
  plannedFromSheet,
  readRemoteCsv,
  readUpload,
  type PlannedPoint,
} from '@/lib/wfm/sheets'
import type { Json, OrgRole } from '@/types/database'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'

const STEPS = ['Import', 'Prévision', 'Paramétrage WFM', 'Plan & Restitution'] as const
const MODELS: { id: PythonModel; title: string; text: string }[] = [
  { id: 'Auto', title: 'Recommandé (Auto)', text: 'Le moteur Python compare Holt-Winters et LightGBM et retient le plus faible WAPE.' },
  { id: 'Moyenne mobile', title: 'Moyenne mobile', text: 'Moyenne des 28 derniers jours, par jour de semaine, calculée sur Render.' },
  { id: 'Holt-Winters', title: 'Saisonnalité & Tendances', text: 'Holt-Winters additif du backend Python, avec son repli si l’historique est court.' },
  { id: 'LightGBM', title: 'IA & Machine Learning', text: 'LightGBM calendaire du backend Python, pondéré avec la saisonnalité.' },
  { id: 'Hybride', title: 'Modèle Hybride', text: 'Fusion des plans Python Holt-Winters et LightGBM, pondérée par l’inverse du WAPE.' },
]
const WRITERS = new Set<OrgRole>(['owner', 'admin', 'manager'])
const fieldClass = 'h-10 w-full rounded-xl border border-[#E2E0D8] bg-white px-3 text-sm text-[#0F2D46]'

type SkillRef = HubSkill

function inferFlow(skill: SkillRef): QueueParam['flow'] {
  if (skill.channel === 'email' || skill.channel === 'backoffice') return 'cold'
  const text = `${skill.name} ${skill.code}`.toLowerCase()
  if (text.includes('mail') || text.includes('ticket') || text.includes('back') || text.includes('dossier')) return 'cold'
  return 'hot'
}

function erlangPayload(param: QueueParam) {
  const amplitude = param.openHours > 0 ? param.openHours : 8
  const shrinkage = Math.min(100, Math.max(0, Math.round(param.shrinkage * 100)))
  const treatmentHours = param.treatmentHours > 0 ? param.treatmentHours : 24
  return {
    volume_horaire: 0,
    aht: Math.max(1, Math.round(param.ahtSec)),
    sla_cible: Math.round(param.sla * 100),
    temps_cible: Math.max(1, Math.round(param.targetAnswerSec)),
    shrinkage,
    heures_ouverture: amplitude,
    type_flux: param.flow === 'cold' ? 'froid' as const : 'chaud' as const,
    backlog: Math.max(0, Math.round(param.backlog ?? 0)),
    delai_sla_jours: Math.max(1, Math.round(treatmentHours / 24)),
    taux_occupation: Math.round(param.maxOccupancy * 100),
    heures_travaillees: Math.round(amplitude * (1 - shrinkage / 100) * 10) / 10,
  }
}

function defaultParam(skill: SkillRef, aht: number | undefined, standardDayHours: number): QueueParam {
  const flow = inferFlow(skill)
  return {
    skillId: skill.id,
    flow,
    ahtSec: aht && aht > 0 ? Math.round(aht) : flow === 'cold' ? 900 : 300,
    sla: flow === 'cold' ? 0.9 : 0.8,
    targetAnswerSec: flow === 'cold' ? 3600 : 20,
    maxOccupancy: 0.85,
    shrinkage: 0.25,
    openHours: 8,
    standardDayHours,
    backlog: 0,
    treatmentHours: 24,
  }
}

function skillsFromLabels(ids: string[]): SkillRef[] {
  return ids.map((id) => ({ id, code: id, name: id, channel: null }))
}

function weekdayPattern(points: PlannedPoint[], skillIds: string[]) {
  const pattern: Record<string, number[]> = {}
  for (const skillId of skillIds) {
    const sums = Array.from({ length: 7 }, () => 0)
    const counts = Array.from({ length: 7 }, () => 0)
    for (const point of points) {
      if (point.skillId !== skillId) continue
      const day = mondayIndex(point.date)
      sums[day] += point.fte
      counts[day] += 1
    }
    pattern[skillId] = sums.map((sum, index) => (counts[index] ? sum / counts[index] : 0))
  }
  return pattern
}

function formatNumber(value: number, digits = 0) {
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(value)
}

function coverTone(ratio: number | null) {
  const percent = ratio == null ? null : ratio * 100
  return { label: coverageLabel(percent), className: coverageClass(percent) }
}

function asJson(value: unknown): Json {
  return JSON.parse(JSON.stringify(value)) as Json
}

function isoToFr(iso: string) {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})/)
  return match ? `${match[3]}/${match[2]}/${match[1]}` : iso
}

function frToIso(date: string) {
  const match = date.match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
  return match ? `${match[3]}-${match[2]}-${match[1]}` : date
}

type PythonModel = 'Auto' | 'Moyenne mobile' | 'Holt-Winters' | 'LightGBM' | 'Hybride'

type RemoteForecast = {
  sourceKey: string
  retenu: string
  asked: PythonModel
  message: string
  wape: Partial<Record<PythonModel, number | null>>
  plans: { skill: string; wape: number | null; lignes: { date: string; volume_prevu: number; etp_moyen_requis: number }[] }[]
}

function pythonModel(value: string): PythonModel {
  if (value === 'Holt-Winters' || value === 'seasonal') return 'Holt-Winters'
  if (value === 'LightGBM' || value === 'ml' || value === 'calendar') return 'LightGBM'
  if (value === 'Hybride' || value === 'hybrid') return 'Hybride'
  if (value === 'Moyenne mobile' || value === 'mobile') return 'Moyenne mobile'
  return 'Auto'
}

export function ForecastBoard() {
  const { membership } = useDashboard()
  const onboarding = useOnboardingOptional()
  const searchParams = useSearchParams()
  const canWrite = WRITERS.has(membership.role)
  const fileRef = useRef<HTMLInputElement>(null)
  const uploadKind = useRef<'history' | 'planned'>('history')
  const [adjustedDone, setAdjustedDone] = useState(false)
  const [synthesisDone, setSynthesisDone] = useState(false)
  const [supabase, setSupabase] = useState<SupabaseClient<Database> | null>(null)
  const [step, setStep] = useState(0)
  const [skills, setSkills] = useState<SkillRef[]>([])
  const [history, setHistory] = useState<HistoryPoint[]>([])
  const [planned, setPlanned] = useState<PlannedPoint[]>([])
  const [params, setParams] = useState<Record<string, QueueParam>>({})
  const [holidays, setHolidays] = useState<HolidayMark[]>([])
  const [standardDayHours, setStandardDayHours] = useState(7.5)
  const [historySummary, setHistorySummary] = useState<string | null>(null)
  const [peopleSummary, setPeopleSummary] = useState<string | null>(null)
  const [recap, setRecap] = useState<PeoplePlan['recap']>([])
  const [flow, setFlow] = useState<'hot' | 'cold'>('hot')
  const [quick, setQuick] = useState({ sla: '80', delay: '20', occupancy: '85' })
  const [horizon, setHorizon] = useState<HorizonMonths>(1)
  const [model, setModel] = useState<PythonModel>('Auto')
  const [closedChoice, setClosedChoice] = useState<Record<string, boolean>>({})
  const [remote, setRemote] = useState<RemoteForecast | null>(null)
  const [calculating, setCalculating] = useState(false)
  const requestSeq = useRef(0)
  const [events, setEvents] = useState<EventAdjustment[]>([])
  const [chocs, setChocs] = useState<Record<string, string>>({})
  const capacityOnce = useRef(false)
  const [overrideAll, setOverrideAll] = useState('')
  const [overrideSkill, setOverrideSkill] = useState<Record<string, string>>({})
  const [grain, setGrain] = useState<PlanGrain>('day')
  const [hideClosed, setHideClosed] = useState(false)
  const [skillTab, setSkillTab] = useState('all')
  const [sourceMode, setSourceMode] = useState<'file' | 'web'>('file')
  const [remoteUrl, setRemoteUrl] = useState('')
  const [modal, setModal] = useState<'events' | 'summary' | null>(null)
  const [schemaReady, setSchemaReady] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const guide = searchParams.get('guide')
    if (guide === 'plan') setStep(3)
    else if (guide === '1' && onboarding?.current === 'forecast_generated') setStep(1)
  }, [onboarding?.current, searchParams])

  useEffect(() => {
    const client = getBrowserSupabase()
    if (!client) {
      setError('Supabase n’est pas configuré.')
      return
    }
    setSupabase(client)
    let cancelled = false
    void Promise.all([loadScenario(client, membership.organizationId), loadHubHistory(client, membership.organizationId)])
      .then(([result, hub]) => {
        if (cancelled) return
        setSchemaReady(result.ready)
        if (result.row) {
          if (result.row.horizon_months === 1 || result.row.horizon_months === 3 || result.row.horizon_months === 6 || result.row.horizon_months === 12) {
            setHorizon(result.row.horizon_months)
          }
          if (result.row.forecast_model) setModel(pythonModel(result.row.forecast_model))
          if (Array.isArray(result.row.event_adjustments)) setEvents(result.row.event_adjustments as EventAdjustment[])
          if (Array.isArray(result.row.queue_params)) {
            const next: Record<string, QueueParam> = {}
            for (const item of result.row.queue_params as QueueParam[]) {
              if (item && typeof item.skillId === 'string') {
                next[item.skillId] = { ...item, backlog: item.backlog ?? 0, treatmentHours: item.treatmentHours ?? 24 }
              }
            }
            setParams(next)
          }
          const overrides = result.row.manual_fte_overrides
          if (overrides && typeof overrides === 'object' && !Array.isArray(overrides)) {
            const record = overrides as { all?: number | null; bySkill?: Record<string, number> }
            setOverrideAll(record.all == null ? '' : String(record.all))
            setOverrideSkill(Object.fromEntries(Object.entries(record.bySkill ?? {}).map(([key, value]) => [key, String(value)])))
          }
        }
        setStandardDayHours(hub.standardDayHours)
        setHolidays(hub.holidays)
        setHistorySummary(hub.summary)
        if (hub.history.length > 0) {
          rememberSkills(hub.skills, hub.aht, hub.standardDayHours)
          setHistory(hub.history)
        }
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'Historique illisible.')
      })
    return () => {
      cancelled = true
    }
  }, [membership.organizationId])

  function rememberSkills(nextSkills: SkillRef[], aht: Record<string, number>, hours: number) {
    setStandardDayHours(hours)
    setSkills(nextSkills)
    setParams((current) => {
      const next = { ...current }
      for (const skill of nextSkills) {
        next[skill.id] = next[skill.id]
          ? { ...next[skill.id], standardDayHours: hours, ahtSec: aht[skill.id] && aht[skill.id] > 0 ? Math.round(aht[skill.id]) : next[skill.id].ahtSec }
          : defaultParam(skill, aht[skill.id], hours)
      }
      return next
    })
  }

  async function loadHub() {
    if (!supabase) return
    setBusy(true)
    setError(null)
    try {
      const hub = await loadHubHistory(supabase, membership.organizationId)
      rememberSkills(hub.skills, hub.aht, hub.standardDayHours)
      setHistory(hub.history)
      setHolidays(hub.holidays)
      setHistorySummary(hub.summary)
      setNotice(null)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Historique illisible.')
    } finally {
      setBusy(false)
    }
  }

  function loadExampleHistory() {
    const sample = buildSample()
    rememberSkills(sample.skills, sample.aht, standardDayHours)
    setHistory(sample.history)
    setPlanned(sample.planned)
    setHolidays([{ date: todayIso(), name: 'Exemple férié', unworked: true }])
    setHistorySummary('Exemple : 28 jours, Support N1, Facturation, Onboarding et Back-Office.')
    setPeopleSummary('Exemple d’ETP planifiés chargé avec l’historique.')
    setRecap(sample.skills.map((skill, index) => ({ team: 'Exemple', skill: skill.name, fte: [9.4, 6.2, 4.6, 3.4][index] })))
    setError(null)
  }

  async function importCapacity() {
    setBusy(true)
    setError(null)
    try {
      const dates = [...new Set((remote?.plans ?? []).flatMap((skill) => skill.lignes.map((line) => line.date)))].sort()
      const query = dates.length > 0 ? `?start=${dates[0]}&end=${dates[dates.length - 1]}` : ''
      const response = await fetch(`/api/v1/capacity${query}`)
      const body = (await response.json()) as {
        error?: string
        summary?: string
        recap?: PeoplePlan['recap']
        rows?: { date: string; skillId: string; netFte: number; shrinkagePct: number }[]
      }
      if (!response.ok) throw new Error(body.error || 'Capacité indisponible.')
      const rows = body.rows ?? []
      if (rows.length === 0) {
        const message = body.summary ?? 'Aucune capacité nette sur l’horizon demandé.'
        setPeopleSummary(message)
        setNotice(message)
        setRecap(body.recap ?? [])
        return
      }
      setPlanned(rows.map((row) => ({ date: row.date, skillId: row.skillId, fte: row.netFte })))
      const shrinkage = new Map<string, number[]>()
      for (const row of rows) {
        const list = shrinkage.get(row.skillId) ?? []
        list.push(row.shrinkagePct)
        shrinkage.set(row.skillId, list)
      }
      setParams((current) => {
        const next = { ...current }
        for (const [skillId, values] of shrinkage) {
          if (!next[skillId] || values.length === 0) continue
          const average = values.reduce((sum, value) => sum + value, 0) / values.length
          next[skillId] = { ...next[skillId], shrinkage: average / 100 }
        }
        return next
      })
      setRecap(body.recap ?? [])
      const message = body.summary ?? 'Capacités nettes importées depuis E-Z People.'
      setPeopleSummary(message)
      setNotice(message)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Capacité indisponible.')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (!supabase || history.length === 0 || capacityOnce.current) return
    if (history.some((point) => point.skillId.startsWith('sample:'))) return
    capacityOnce.current = true
    void importCapacity()
  }, [history, supabase])

  async function syncPeople() {
    if (!supabase) return
    setBusy(true)
    setError(null)
    try {
      const dates = [...new Set(history.map((point) => point.date))].sort()
      const result = await loadPeoplePlan(supabase, membership.organizationId, dates)
      setPlanned(result.planned)
      setRecap(result.recap)
      if (result.holidays) setHolidays(result.holidays)
      setPeopleSummary(result.summary)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Les ETP People sont illisibles.')
    } finally {
      setBusy(false)
    }
  }

  function loadExamplePlan() {
    const sample = buildSample()
    const target = skills.length > 0 ? skills : sample.skills
    if (skills.length === 0) {
      rememberSkills(sample.skills, sample.aht, standardDayHours)
      setHistory(sample.history)
    }
    const sourceDates = history.length > 0 ? [...new Set(history.map((point) => point.date))] : [...new Set(sample.history.map((point) => point.date))]
    const levels = [9.4, 6.2, 4.6, 3.4]
    setPlanned(
      sourceDates.flatMap((date) =>
        target.map((skill, index) => ({
          date,
          skillId: skill.id,
          fte: Number((levels[index % levels.length] * (mondayIndex(date) >= 5 ? 0.35 : 1)).toFixed(2)),
        })),
      ),
    )
    setRecap(target.map((skill, index) => ({ team: 'Exemple', skill: skill.name, fte: levels[index % levels.length] })))
    setPeopleSummary('Exemple d’ETP planifiés sur 4 semaines.')
  }

  async function keepHistory(imported: { points: HistoryPoint[]; aht: Record<string, number> }, fileName: string) {
    if (!supabase || imported.points.length === 0) {
      const ids = [...new Set(imported.points.map((point) => point.skillId))]
      rememberSkills(skillsFromLabels(ids), imported.aht, standardDayHours)
      setHistory(imported.points)
      setHistorySummary(`${imported.points.length} lignes lues dans ${fileName}.`)
      return
    }
    setBusy(true)
    try {
      const saved = await persistQueueHistory(supabase, membership.organizationId, imported.points, imported.aht, fileName)
      rememberSkills(saved.skills, saved.aht, standardDayHours)
      setHistory(saved.points)
      setHistorySummary(`${saved.points.length} lignes lues dans ${fileName} et enregistrées dans le Data Hub.`)
      setNotice('L’historique est disponible pour People, Perf et Forecast.')
    } catch (caught) {
      const ids = [...new Set(imported.points.map((point) => point.skillId))]
      rememberSkills(skillsFromLabels(ids), imported.aht, standardDayHours)
      setHistory(imported.points)
      setHistorySummary(`${imported.points.length} lignes lues dans ${fileName}.`)
      setError(caught instanceof Error ? caught.message : 'Enregistrement Data Hub impossible.')
    } finally {
      setBusy(false)
    }
  }

  async function onFile(file: File) {
    setError(null)
    try {
      const sheet = await readUpload(file)
      if (uploadKind.current === 'history') {
        await keepHistory(historyFromSheet(sheet.headers, sheet.rows), file.name)
      } else {
        const points = plannedFromSheet(sheet.headers, sheet.rows)
        setPlanned(points)
        setPeopleSummary(`${points.length} lignes d’ETP lues dans ${file.name}.`)
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Fichier illisible.')
    }
  }

  async function loadLink() {
    setError(null)
    setBusy(true)
    try {
      const sheet = await readRemoteCsv(remoteUrl.trim())
      if (step === 0) {
        await keepHistory(historyFromSheet(sheet.headers, sheet.rows), 'google-sheets.csv')
      } else {
        const points = plannedFromSheet(sheet.headers, sheet.rows)
        setPlanned(points)
        setPeopleSummary(`${points.length} lignes d’ETP lues depuis le lien.`)
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Lien illisible.')
    } finally {
      setBusy(false)
    }
  }

  function applyQuick() {
    const sla = Number(quick.sla.replace(',', '.')) / 100
    const delay = Number(quick.delay.replace(',', '.'))
    const occupancy = Number(quick.occupancy.replace(',', '.')) / 100
    setParams((current) => {
      const next = { ...current }
      for (const skill of skills) {
        const param = next[skill.id]
        if (!param || param.flow !== flow) continue
        next[skill.id] = {
          ...param,
          sla: Number.isFinite(sla) ? sla : param.sla,
          targetAnswerSec: Number.isFinite(delay) ? delay : param.targetAnswerSec,
          maxOccupancy: Number.isFinite(occupancy) ? occupancy : param.maxOccupancy,
        }
      }
      return next
    })
  }

  function patchParam(skillId: string, patch: Partial<QueueParam>) {
    setParams((current) => ({ ...current, [skillId]: { ...current[skillId], ...patch } }))
  }

  const queueParams = useMemo(
    () => skills.map((skill) => params[skill.id]).filter((param): param is QueueParam => Boolean(param)),
    [params, skills],
  )
  const parsedAll = overrideAll.trim() === '' ? null : Number(overrideAll.replace(',', '.'))
  const overrides = useMemo(
    () => ({
      all: parsedAll != null && Number.isFinite(parsedAll) ? parsedAll : null,
      bySkill: Object.fromEntries(
        Object.entries(overrideSkill)
          .filter(([, value]) => value.trim() !== '' && Number.isFinite(Number(value.replace(',', '.'))))
          .map(([skillId, value]) => [skillId, Number(value.replace(',', '.'))]),
      ),
    }),
    [overrideAll, overrideSkill, parsedAll],
  )
  const forecastKey = useMemo(
    () => JSON.stringify({
      model,
      horizon,
      history: history.map((point) => [point.date, point.skillId, point.offered]),
      params: queueParams.map((param) => [param.skillId, param.flow, param.ahtSec, param.sla, param.targetAnswerSec, param.shrinkage, param.maxOccupancy, param.openHours, param.backlog, param.treatmentHours]),
    }),
    [history, horizon, model, queueParams],
  )
  const plan = useMemo(() => {
    if (!remote) return [] as PlanDay[]
    const opening = { saturday: false, sunday: false }
    for (const point of history) {
      if (!(point.offered > 0)) continue
      const day = mondayIndex(point.date)
      if (day === 5) opening.saturday = true
      if (day === 6) opening.sunday = true
    }
    const pattern = weekdayPattern(planned, skills.map((skill) => skill.id))
    const orgHoliday = new Map(holidays.map((holiday) => [holiday.date, holiday]))
    const days: PlanDay[] = []
    for (const skillPlan of remote.plans) {
      for (const line of skillPlan.lignes) {
        const dayIndex = mondayIndex(line.date)
        if ((dayIndex === 5 && !opening.saturday) || (dayIndex === 6 && !opening.sunday)) continue
        const specific = overrides.bySkill[skillPlan.skill]
        const plannedKnown = specific ?? overrides.all ?? pattern[skillPlan.skill]?.[dayIndex] ?? 0
        const fr = isoToFr(line.date)
        const french = ferieDuJour(fr)
        const marked = orgHoliday.get(line.date) ?? null
        let holiday: PlanDay['holiday'] = null
        let holidayName: string | null = null
        let closed = false
        if (french || marked) {
          holidayName = french?.nom ?? marked?.name ?? null
          const choice = closedChoice[`${skillPlan.skill}|${line.date}`]
          closed = choice != null ? choice : french ? estChomeParDefaut(french, Number.isFinite(plannedKnown) ? plannedKnown : null) : Boolean(marked?.unworked)
          holiday = closed ? 'off' : 'worked'
        }
        const ajuste = ajusterLigne(
          { date: fr, volume_prevu: line.volume_prevu, etp_moyen_requis: line.etp_moyen_requis },
          pourcentagePeriode(fr, chocs),
        )
        let volume = ajuste.volume_prevu
        let requiredFte = ajuste.etp_moyen_requis
        if (closed) {
          volume = 0
          requiredFte = 0
        }
        days.push({
          date: line.date,
          skillId: skillPlan.skill,
          volume,
          requiredFte,
          plannedFte: closed ? 0 : Math.max(0, plannedKnown),
          holiday,
          holidayName,
        })
      }
    }
    return days
  }, [chocs, closedChoice, history, holidays, overrides, planned, remote, skills])

  const scoped = skillTab === 'all' ? sumByDate(plan) : plan.filter((day) => day.skillId === skillTab)
  const brut: PlanLigne[] = scoped.map((day) => ({
    date: isoToFr(day.date),
    volume_prevu: day.volume,
    etp_moyen_requis: day.requiredFte,
  }))
  const presented = presenterPlan({
    brut,
    ajuste: brut,
    etpPlanifies: scoped.map((day) => day.plannedFte),
    avecCouverture: true,
    vue: grain === 'week' ? 'hebdo' : grain === 'month' ? 'mensuel' : 'journalier',
    moisFiltre: null,
    feries: Object.fromEntries(
      scoped
        .filter((day) => day.holiday)
        .map((day) => [isoToFr(day.date), { nom: day.holidayName ?? 'Férié', chome: day.holiday === 'off' }]),
    ),
    masquerChomes: hideClosed,
  })
  const table = presented.lignes
  const chartPoints = pointsLectureGraphique(brut.filter((ligne) => ligne.volume_prevu > 0 || ligne.etp_moyen_requis > 0))
  const historyPreview = (() => {
    const totals = new Map<string, number>()
    for (const point of history) totals.set(point.date, (totals.get(point.date) ?? 0) + point.offered)
    return [...totals.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([date, volume]) => ({
      label: isoToFr(date).slice(0, 5),
      volume,
      requiredFte: 0,
      plannedFte: 0,
    }))
  })()
  function wapeText(id: PythonModel) {
    if (!remote) return 'WAPE calculé par Python'
    const direct = remote.wape[id]
    if (direct != null) return `WAPE ${formatNumber(direct, 1)} %`
    if (id === 'Auto') {
      const scores = [remote.wape['Holt-Winters'], remote.wape.LightGBM].filter((value): value is number => value != null)
      return scores.length ? `WAPE ${formatNumber(Math.min(...scores), 1)} %` : 'WAPE calculé par Python'
    }
    if (id === 'Hybride' && remote.asked === 'Hybride') {
      const score = remote.plans.find((plan) => plan.wape != null)?.wape
      return score == null ? 'WAPE calculé par Python' : `WAPE ${formatNumber(score, 1)} %`
    }
    return 'WAPE calculé par Python'
  }
  const volume = table.reduce((sum, row) => sum + row.volumeAjuste, 0)
  const requiredMean = table.length ? table.reduce((sum, row) => sum + row.etpRequis, 0) / table.length : 0
  const plannedValues = table.map((row) => row.etpPlanifie).filter((value): value is number => value != null)
  const plannedMean = plannedValues.length ? plannedValues.reduce((sum, value) => sum + value, 0) / plannedValues.length : 0
  const cover = coverageRatio(plannedMean, requiredMean)
  const tone = coverTone(cover)
  const visibleSkills = skills.filter((skill) => params[skill.id]?.flow === flow)
  const retainedLabel = remote?.retenu ?? model
  const forecastStale = remote != null && remote.sourceKey !== forecastKey

  async function runForecast() {
    if (history.length === 0 || queueParams.length === 0) {
      setError('Importez un historique avant de lancer le moteur Python.')
      return
    }
    const seq = requestSeq.current + 1
    requestSeq.current = seq
    setCalculating(true)
    setError(null)
    try {
      const response = await fetch('/api/forecast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modele: model,
          nb_mois: horizon,
          series: queueParams.map((param) => ({
            skill: param.skillId,
            donnees: history
              .filter((point) => point.skillId === param.skillId && Number.isFinite(point.offered))
              .map((point) => ({ date: isoToFr(point.date), volume: point.offered, file: param.skillId })),
            parametres_erlang: erlangPayload(param),
          })).filter((serie) => serie.donnees.length > 0),
        }),
      })
      const body = (await response.json()) as RemoteForecast & { error?: string }
      if (seq !== requestSeq.current) return
      if (!response.ok) throw new Error(body.error || 'Le moteur Python n’a pas renvoyé de plan.')
      setRemote({
        sourceKey: forecastKey,
        retenu: body.retenu || model,
        asked: model,
        message: body.message || 'Plan généré par le moteur Python.',
        wape: body.wape ?? {},
        plans: body.plans ?? [],
      })
      setNotice(body.message || 'Plan généré par le moteur Python.')
      onboarding?.completeMilestone('forecast_generated')
    } catch (caught) {
      if (seq !== requestSeq.current) return
      setError(caught instanceof Error ? caught.message : 'Le moteur Python est injoignable.')
    } finally {
      if (seq === requestSeq.current) setCalculating(false)
    }
  }

  function markAdjustment() {
    setAdjustedDone(true)
  }

  function openSummary() {
    setModal('summary')
    setSynthesisDone(true)
  }

  useEffect(() => {
    if (adjustedDone && synthesisDone) onboarding?.completeMilestone('plan_adjusted_exported')
  }, [adjustedDone, onboarding, synthesisDone])

  async function recalculate() {
    await runForecast()
    if (!supabase || !canWrite) return
    try {
      const saved = await saveScenario(supabase, membership.organizationId, {
        horizon_months: horizon,
        forecast_model: model,
        queue_params: asJson(queueParams),
        event_adjustments: asJson(events),
        manual_fte_overrides: asJson(overrides),
      })
      setSchemaReady(saved)
      if (!saved) setNotice('Le plan vient du moteur Python. Appliquez la migration 006 pour l’enregistrer.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Enregistrement impossible.')
    }
  }

  function reset() {
    setStep(0)
    setSkills([])
    setHistory([])
    setPlanned([])
    setParams({})
    setHolidays([])
    setHistorySummary(null)
    setPeopleSummary(null)
    setRecap([])
    setEvents([])
    setChocs({})
    capacityOnce.current = false
    setOverrideAll('')
    setOverrideSkill({})
    setSkillTab('all')
    setClosedChoice({})
    setRemote(null)
    setNotice(null)
    setError(null)
  }

  const summary = [
    `Plan de production — ${horizon} mois — ${MODELS.find((item) => item.id === model)?.title ?? model}`,
    `Modèle retenu : ${retainedLabel}.`,
    verdict(cover == null ? null : cover * 100),
    `Volume prévu : ${formatNumber(volume)}`,
    `ETP requis moyen : ${formatNumber(requiredMean, 2)}`,
    `ETP planifiés moyen : ${formatNumber(plannedMean, 2)}`,
    `Couverture : ${cover == null ? '—' : `${formatNumber(cover * 100, 1)} %`} (${tone.label})`,
    Object.values(chocs).some((value) => pourcentageLu(value) !== 0) ? 'Ajustements événementiels appliqués par semaine ou par mois.' : 'Aucun ajustement événementiel.',
  ].join('\n')

  function dossierSynthese(): DossierSynthese {
    const ecart = plannedMean - requiredMean
    const pic = table.reduce<{ label: string; etp: number } | null>((best, row) => {
      if (!best || row.etpRequis > best.etp) return { label: row.periode, etp: row.etpRequis }
      return best
    }, null)
    const donnees = {
      wape: remote?.wape[model] ?? null,
      volumeBrut: Math.round(volume),
      volumeAjuste: Math.round(volume),
      etpMoyen: Number(requiredMean.toFixed(1)),
      ecart: Number(ecart.toFixed(1)),
      pic: pic ? `${pic.label} · ${formatNumber(pic.etp, 1)} ETP` : '—',
    }
    const colonnes: { id: IdSynthese; nom: string; source: PythonModel }[] = [
      { id: 'saison', nom: 'Holt-Winters', source: 'Holt-Winters' },
      { id: 'ia', nom: 'LightGBM', source: 'LightGBM' },
      { id: 'hybride', nom: 'Hybride', source: 'Hybride' },
    ]
    const recommande: IdSynthese | null = model === 'LightGBM' ? 'ia' : model === 'Hybride' ? 'hybride' : model === 'Holt-Winters' || model === 'Auto' ? 'saison' : null
    return {
      hypotheses: [
        { label: 'Horizon', valeur: `${horizon} mois` },
        { label: 'Modèle retenu', valeur: retainedLabel },
        { label: 'DMT observée', valeur: queueParams.length ? `${Math.round(queueParams.reduce((sum, param) => sum + param.ahtSec, 0) / queueParams.length)} s` : '—' },
        { label: 'Couverture', valeur: cover == null ? '—' : `${formatNumber(cover * 100, 1)} %` },
      ],
      modeles: colonnes.map((colonne) => ({
        id: colonne.id,
        nom: colonne.nom,
        donnees: remote?.wape[colonne.source] == null && colonne.source !== model ? null : { ...donnees, wape: remote?.wape[colonne.source] ?? donnees.wape },
      })),
      recommande,
      verdict: verdict(cover == null ? null : cover * 100),
    }
  }

  function exportBook() {
    exporterSyntheseExcel(dossierSynthese())
  }

  async function exportSlides() {
    await exporterSynthesePptx(dossierSynthese())
  }

  return (
    <div className="bg-[#F7F6F1] px-6 pb-28 pt-6 lg:px-8">
      <PageHeader
        eyebrow="Prévision & WFM"
        title={STEPS[step]}
        description="Dimensionnez les files à partir de l’historique du Data Hub et des ETP People."
        action={
          <button type="button" onClick={reset} className="inline-flex items-center gap-2 rounded-xl border border-[#E2E0D8] bg-white px-4 py-2 text-sm font-semibold text-[#0F2D46]">
            <RotateCcw className="h-4 w-4" />
            Réinitialiser
          </button>
        }
      />
      <ol className="mt-6 grid grid-cols-2 gap-2 md:grid-cols-4">
        {STEPS.map((label, index) => (
          <li key={label} className={`rounded-2xl border px-3 py-2 text-sm ${index === step ? 'border-[#F4C430] bg-white font-semibold text-[#0F2D46]' : index < step ? 'border-[#E2E0D8] bg-white text-[#0F2D46]' : 'border-[#E2E0D8] bg-[#F7F6F1] text-slate-400'}`}>
            <span className={`mr-2 inline-flex h-6 w-6 items-center justify-center rounded-full text-xs ${index <= step ? 'bg-[#F4C430] text-[#0F2D46]' : 'bg-white text-slate-400'}`}>{index + 1}</span>
            {label}
          </li>
        ))}
      </ol>
      {error ? <p className="mt-4 rounded-2xl bg-[#f8e6e4] px-4 py-3 text-sm text-[#8d2b2b]">{error}</p> : null}
      {calculating ? (
        <p className="mt-4 flex items-center gap-2 rounded-2xl border border-[#E2E0D8] bg-white px-4 py-3 text-sm text-[#0F2D46]">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Le moteur Python calcule la prévision et les ETP. Le serveur Render peut mettre jusqu’à une minute à se réveiller.
        </p>
      ) : null}
      {notice ? <p className="mt-4 rounded-2xl border border-[#E2E0D8] bg-white px-4 py-3 text-sm text-[#0F2D46]">{notice}</p> : null}
      {forecastStale && !calculating ? <p className="mt-4 rounded-2xl border border-[#F4C430] bg-white px-4 py-3 text-sm text-[#0F2D46]">Le modèle ou l’historique a changé. Relancez le calcul pour interroger à nouveau le moteur Python.</p> : null}
      {!schemaReady ? (
        <p className="mt-4 rounded-2xl border border-[#E2E0D8] bg-white px-4 py-3 text-sm text-[#0F2D46]">
          Appliquez la migration 006 pour enregistrer le scénario. Le calcul Python reste disponible.
        </p>
      ) : null}

      {step === 0 ? (
        <section className="mt-6 grid gap-4">
          <button type="button" disabled={busy} onClick={() => void loadHub()} className="w-fit rounded-xl bg-[#F4C430] px-4 py-2 text-sm font-semibold text-[#0F2D46] hover:brightness-95 disabled:opacity-50">
            Recharger l’historique du Data Hub
          </button>
          <div className="inline-grid w-fit grid-flow-col rounded-full border border-[#E2E0D8] bg-white p-1">
            <button type="button" onClick={() => setSourceMode('file')} className={`rounded-full px-4 py-1.5 text-sm ${sourceMode === 'file' ? 'bg-[#F4C430] font-semibold text-[#0F2D46]' : 'text-[#0F2D46]'}`}>Fichier local (.xlsx/.csv)</button>
            <button type="button" onClick={() => setSourceMode('web')} className={`rounded-full px-4 py-1.5 text-sm ${sourceMode === 'web' ? 'bg-[#F4C430] font-semibold text-[#0F2D46]' : 'text-[#0F2D46]'}`}>Lien Web (Google Sheets CSV)</button>
          </div>
          {sourceMode === 'file' ? (
            <button type="button" onClick={() => { uploadKind.current = 'history'; fileRef.current?.click() }} className="w-fit rounded-xl border border-[#E2E0D8] bg-white px-4 py-2 text-sm font-semibold text-[#0F2D46]">
              Choisir un fichier
            </button>
          ) : (
            <div className="flex flex-wrap gap-2">
              <input value={remoteUrl} onChange={(event) => setRemoteUrl(event.target.value)} placeholder="https://docs.google.com/spreadsheets/d/.../edit" className={`${fieldClass} max-w-xl`} />
              <button type="button" disabled={busy || !remoteUrl.trim()} onClick={() => void loadLink()} className="rounded-xl border border-[#E2E0D8] bg-white px-4 py-2 text-sm font-semibold text-[#0F2D46] disabled:opacity-50">Charger le lien</button>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void downloadHistoryTemplate()} className="rounded-xl border border-[#E2E0D8] bg-white px-4 py-2 text-sm font-semibold text-[#0F2D46]">Télécharger le modèle</button>
            <button type="button" onClick={loadExampleHistory} className="rounded-xl border border-[#E2E0D8] bg-white px-4 py-2 text-sm font-semibold text-[#0F2D46]">Charger des données d’exemple</button>
          </div>
          {historySummary ? <p className="rounded-2xl border border-[#E2E0D8] bg-white p-4 text-sm text-[#0F2D46]">{historySummary}</p> : null}
        </section>
      ) : null}

      {step === 1 ? (
        <section className="mt-6 grid gap-4">
          <div className="flex flex-wrap gap-2" data-onboarding="forecast-horizon">
            {([1, 3, 6, 12] as const).map((value) => (
              <button key={value} type="button" onClick={() => setHorizon(value)} className={`rounded-full px-4 py-1.5 text-sm ${horizon === value ? 'bg-[#F4C430] font-semibold text-[#0F2D46]' : 'border border-[#E2E0D8] bg-white text-[#0F2D46]'}`}>
                {value} mois
              </button>
            ))}
          </div>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5" data-onboarding="forecast-model">
            {MODELS.map((item) => (
              <button key={item.id} type="button" onClick={() => setModel(item.id)} className={`rounded-2xl border bg-white p-4 text-left ${model === item.id ? 'border-[#F4C430] ring-2 ring-[#F4C430]' : 'border-[#E2E0D8]'}`}>
                <h2 className="font-bold text-[#0F2D46]">{item.title}</h2>
                <p className="mt-1 text-sm text-slate-500">{item.text}</p>
                <p className="mt-2 text-xs font-semibold text-[#0F2D46]">{wapeText(item.id)}</p>
              </button>
            ))}
          </div>
          <button type="button" disabled={calculating || history.length === 0} onClick={() => void runForecast()} data-onboarding="forecast-wape" className="w-fit rounded-xl bg-[#F4C430] px-4 py-2 text-sm font-semibold text-[#0F2D46] disabled:opacity-50">Calculer le score WAPE</button>
          <div className="rounded-2xl border border-[#E2E0D8] bg-white p-4">
            <PlanChart rows={remote ? chartPoints.map((point) => ({ label: point.label, volume: point.volume, requiredFte: point.etp, plannedFte: point.etp })) : historyPreview} />
          </div>
          <GuidedSpotlight
            tipId="forecast-model"
            target="forecast-model"
            title="Choisir le modèle de prévision"
            why="Auto compare Holt-Winters et LightGBM et retient le plus faible WAPE. C’est le point de départ le plus sûr."
            active={Boolean(onboarding?.current === 'forecast_generated' && step === 1)}
          />
        </section>
      ) : null}

      {step === 2 ? (
        <section className="mt-6 grid gap-4" data-onboarding="forecast-params">
          <p className="text-sm text-[#0F2D46]">Les capacités nettes et le taux de démarque viennent d’E-Z People. La DMT observée vient de Perf lorsqu’elle existe. Les valeurs restent modifiables pour une simulation.</p>
          <GuidedSpotlight
            tipId="forecast-params"
            target="forecast-params"
            title="Paramétrer le dimensionnement"
            why="SLA, délai et DMT pilotent Erlang C (chaud) ou le modèle linéaire (froid). Une DMT trop basse sous-estime les ETP requis."
            active={Boolean(onboarding?.current === 'forecast_generated' && step === 2)}
          />
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => void importCapacity()} className="rounded-xl bg-[#F4C430] px-4 py-2 text-sm font-semibold text-[#0F2D46] hover:brightness-95 disabled:opacity-50">
              Importer les capacités E-Z People
            </button>
            <button type="button" disabled={busy} onClick={() => void syncPeople()} className="rounded-xl border border-[#E2E0D8] bg-white px-4 py-2 text-sm font-semibold text-[#0F2D46] disabled:opacity-50">
              Synchroniser le détail journalier
            </button>
          </div>
          <div className="inline-grid w-fit grid-flow-col rounded-full border border-[#E2E0D8] bg-white p-1">
            <button type="button" onClick={() => setSourceMode('file')} className={`rounded-full px-4 py-1.5 text-sm ${sourceMode === 'file' ? 'bg-[#F4C430] font-semibold text-[#0F2D46]' : 'text-[#0F2D46]'}`}>Fichier local (.xlsx)</button>
            <button type="button" onClick={() => setSourceMode('web')} className={`rounded-full px-4 py-1.5 text-sm ${sourceMode === 'web' ? 'bg-[#F4C430] font-semibold text-[#0F2D46]' : 'text-[#0F2D46]'}`}>Lien Web</button>
          </div>
          {sourceMode === 'file' ? (
            <button type="button" onClick={() => { uploadKind.current = 'planned'; fileRef.current?.click() }} className="w-fit rounded-xl border border-[#E2E0D8] bg-white px-4 py-2 text-sm font-semibold text-[#0F2D46]">Choisir un fichier</button>
          ) : (
            <div className="flex flex-wrap gap-2">
              <input value={remoteUrl} onChange={(event) => setRemoteUrl(event.target.value)} placeholder="Lien CSV publié" className={`${fieldClass} max-w-xl`} />
              <button type="button" disabled={busy || !remoteUrl.trim()} onClick={() => void loadLink()} className="rounded-xl border border-[#E2E0D8] bg-white px-4 py-2 text-sm font-semibold text-[#0F2D46] disabled:opacity-50">Charger le lien</button>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void downloadPlannedTemplate()} className="rounded-xl border border-[#E2E0D8] bg-white px-4 py-2 text-sm font-semibold text-[#0F2D46]">Télécharger le modèle</button>
            <button type="button" onClick={loadExamplePlan} className="rounded-xl border border-[#E2E0D8] bg-white px-4 py-2 text-sm font-semibold text-[#0F2D46]">Charger des données d’exemple</button>
          </div>
          {peopleSummary ? <p className="rounded-2xl border border-[#E2E0D8] bg-white p-4 text-sm text-[#0F2D46]">{peopleSummary}</p> : null}
          {recap.length > 0 ? (
            <ul className="grid gap-2 md:grid-cols-2">
              {recap.map((row) => (
                <li key={`${row.team}-${row.skill}`} className="rounded-2xl border border-[#E2E0D8] bg-white px-4 py-3 text-sm text-[#0F2D46]">
                  <span className="font-semibold">{row.team}</span> · {row.skill}
                  <span className="mt-1 block text-lg font-bold">{formatNumber(row.fte, 2)} ETP</span>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="grid gap-3 md:grid-cols-2">
            <button type="button" onClick={() => setFlow('hot')} className={`rounded-2xl border bg-white p-5 text-left ${flow === 'hot' ? 'border-[#F4C430] ring-2 ring-[#F4C430]' : 'border-[#E2E0D8]'}`}>
              <h2 className="text-lg font-bold text-[#0F2D46]">Flux Chaud (Téléphonie, Chat, Messaging)</h2>
              <p className="mt-1 text-sm text-slate-500">Calculs basés sur Erlang C</p>
            </button>
            <button type="button" onClick={() => setFlow('cold')} className={`rounded-2xl border bg-white p-5 text-left ${flow === 'cold' ? 'border-[#F4C430] ring-2 ring-[#F4C430]' : 'border-[#E2E0D8]'}`}>
              <h2 className="text-lg font-bold text-[#0F2D46]">Flux froid (e-mails, tickets, encours)</h2>
              <p className="mt-1 text-sm text-slate-500">Calculs basés sur un modèle linéaire</p>
            </button>
          </div>
          <div className="grid gap-3 rounded-2xl border border-[#E2E0D8] bg-white p-4 md:grid-cols-4">
            <p className="md:col-span-4 text-sm font-semibold text-[#0F2D46]">Remplissage rapide</p>
            <label className="grid gap-1 text-xs text-slate-500">SLA (%)<input value={quick.sla} onChange={(event) => setQuick((current) => ({ ...current, sla: event.target.value }))} className={fieldClass} /></label>
            <label className="grid gap-1 text-xs text-slate-500">Délai cible (s)<input value={quick.delay} onChange={(event) => setQuick((current) => ({ ...current, delay: event.target.value }))} className={fieldClass} /></label>
            <label className="grid gap-1 text-xs text-slate-500">Occupation (%)<input value={quick.occupancy} onChange={(event) => setQuick((current) => ({ ...current, occupancy: event.target.value }))} className={fieldClass} /></label>
            <button type="button" onClick={applyQuick} className="self-end rounded-xl bg-[#F4C430] px-4 py-2 text-sm font-semibold text-[#0F2D46]">Appliquer à toutes les files</button>
          </div>
          <div className="overflow-x-auto rounded-2xl border border-[#E2E0D8] bg-white">
            <table className="w-full min-w-[860px] text-left text-sm">
              <thead className="border-b border-[#E2E0D8] text-xs font-semibold uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-3 py-3">File</th>
                  <th className="px-3 py-3">DMT cible (s)</th>
                  {flow === 'hot' ? <th className="px-3 py-3">SLA (%)</th> : null}
                  {flow === 'hot' ? <th className="px-3 py-3">Délai cible (s)</th> : <th className="px-3 py-3">Délai (h)</th>}
                  {flow === 'cold' ? <th className="px-3 py-3">Encours</th> : null}
                  <th className="px-3 py-3">Indisponibilité (%)</th>
                  <th className="px-3 py-3">Occupation (%)</th>
                  <th className="px-3 py-3">Amplitude (h)</th>
                  {flow === 'cold' ? <th className="px-3 py-3">Heures / jour / ETP</th> : null}
                </tr>
              </thead>
              <tbody>
                {visibleSkills.map((skill) => {
                  const param = params[skill.id]
                  if (!param) return null
                  return (
                    <tr key={skill.id} className="border-b border-[#E2E0D8] last:border-0">
                      <td className="px-3 py-3 font-medium text-[#0F2D46]">{skill.name}</td>
                      <td className="px-3 py-3"><input className={fieldClass} value={param.ahtSec} onChange={(event) => patchParam(skill.id, { ahtSec: Number(event.target.value) })} /></td>
                      {flow === 'hot' ? <td className="px-3 py-3"><input className={fieldClass} value={Math.round(param.sla * 1000) / 10} onChange={(event) => patchParam(skill.id, { sla: Number(event.target.value.replace(',', '.')) / 100 })} /></td> : null}
                      {flow === 'hot'
                        ? <td className="px-3 py-3"><input className={fieldClass} value={param.targetAnswerSec} onChange={(event) => patchParam(skill.id, { targetAnswerSec: Number(event.target.value) })} /></td>
                        : <td className="px-3 py-3"><input className={fieldClass} value={param.treatmentHours ?? 24} onChange={(event) => patchParam(skill.id, { treatmentHours: Number(event.target.value.replace(',', '.')) })} /></td>}
                      {flow === 'cold' ? <td className="px-3 py-3"><input className={fieldClass} value={param.backlog ?? 0} onChange={(event) => patchParam(skill.id, { backlog: Number(event.target.value) })} /></td> : null}
                      <td className="px-3 py-3"><input className={fieldClass} value={Math.round(param.shrinkage * 1000) / 10} onChange={(event) => patchParam(skill.id, { shrinkage: Number(event.target.value.replace(',', '.')) / 100 })} /></td>
                      <td className="px-3 py-3"><input className={fieldClass} value={Math.round(param.maxOccupancy * 1000) / 10} onChange={(event) => patchParam(skill.id, { maxOccupancy: Number(event.target.value.replace(',', '.')) / 100 })} /></td>
                      <td className="px-3 py-3"><input className={fieldClass} value={param.openHours} onChange={(event) => patchParam(skill.id, { openHours: Number(event.target.value.replace(',', '.')) })} /></td>
                      {flow === 'cold' ? <td className="px-3 py-3 text-[#0F2D46]">{formatNumber(Math.round(param.openHours * (1 - param.shrinkage) * 10) / 10, 1)}</td> : null}
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {visibleSkills.length === 0 ? <p className="p-4 text-sm text-slate-500">Aucune file de ce flux. Chargez un historique ou changez de carte.</p> : null}
          </div>
        </section>
      ) : null}

      {step === 3 ? (
        <section className="mt-6 grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E2E0D8] bg-white p-4">
            <p className="text-sm text-[#0F2D46]">Modèle retenu : <span className="font-semibold">{retainedLabel}</span> · horizon {horizon} mois</p>
            <button type="button" disabled={busy} onClick={() => void importCapacity()} className="rounded-xl bg-[#F4C430] px-4 py-2 text-sm font-semibold text-[#0F2D46] disabled:opacity-50">Importer les capacités E-Z People</button>
          </div>
          <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-[#E2E0D8] bg-white p-4">
            <label className="grid gap-1 text-xs text-slate-500">Toutes files
              <input value={overrideAll} onChange={(event) => setOverrideAll(event.target.value)} className={fieldClass} inputMode="decimal" />
            </label>
            {skills.map((skill) => (
              <label key={skill.id} className="grid gap-1 text-xs text-slate-500">{skill.name}
                <input value={overrideSkill[skill.id] ?? ''} onChange={(event) => setOverrideSkill((current) => ({ ...current, [skill.id]: event.target.value }))} className={fieldClass} inputMode="decimal" />
              </label>
            ))}
            <button type="button" disabled={calculating} onClick={() => void recalculate()} className="rounded-xl bg-[#F4C430] px-4 py-3 text-sm font-semibold text-[#0F2D46] disabled:opacity-50">Recalculer le plan de production</button>
          </div>
          <div className="flex gap-2 overflow-x-auto">
            <button type="button" onClick={() => setSkillTab('all')} className={`shrink-0 rounded-full px-4 py-1.5 text-sm ${skillTab === 'all' ? 'bg-[#0F2D46] font-semibold text-white' : 'border border-[#E2E0D8] bg-white text-[#0F2D46]'}`}>Vue globale (toutes les files)</button>
            {skills.map((skill) => (
              <button key={skill.id} type="button" onClick={() => setSkillTab(skill.id)} className={`shrink-0 rounded-full px-4 py-1.5 text-sm ${skillTab === skill.id ? 'bg-[#0F2D46] font-semibold text-white' : 'border border-[#E2E0D8] bg-white text-[#0F2D46]'}`}>{skill.name}</button>
            ))}
          </div>
          {!remote && !calculating && !error ? <p className="rounded-2xl border border-[#E2E0D8] bg-white p-4 text-sm text-slate-500">Aucun plan Python pour l’instant. Le calcul part vers Render lorsque vous ouvrez cette étape ou lorsque vous relancez.</p> : null}
          {remote ? <p className="text-sm text-[#0F2D46]">{remote.message}</p> : null}
          <div className="grid gap-3 md:grid-cols-3">
            <article className="rounded-2xl border border-[#E2E0D8] bg-white p-5">
              <p className="text-sm text-slate-500">Volume prévu</p>
              <p className="text-3xl font-bold text-[#0F2D46]">{formatNumber(volume)}</p>
            </article>
            <article className="rounded-2xl border border-[#E2E0D8] bg-white p-5">
              <p className="text-sm text-slate-500">ETP requis moyen</p>
              <p className="text-3xl font-bold text-[#0F2D46]">{formatNumber(requiredMean, 2)}</p>
            </article>
            <article className="rounded-2xl border border-[#E2E0D8] bg-white p-5">
              <p className="text-sm text-slate-500">Couverture (%)</p>
              <p className="text-3xl font-bold text-[#0F2D46]">{cover == null ? '—' : `${formatNumber(cover * 100, 1)} %`}</p>
              <span className={`mt-2 inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${tone.className}`}>{tone.label}</span>
            </article>
          </div>
          <div className="rounded-2xl border border-[#E2E0D8] bg-white p-4">
            <PlanChart rows={chartPoints.map((point) => ({ label: point.label, volume: point.volume, requiredFte: point.etp, plannedFte: point.etp }))} />
          </div>
          <section className="rounded-2xl border border-[#E2E0D8] bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-bold text-[#0F2D46]">Plan de production</h2>
              <div className="flex flex-wrap gap-2">
                <button type="button" data-onboarding="forecast-adjust" onClick={() => setModal('events')} className="rounded-xl border border-[#E2E0D8] px-3 py-2 text-sm font-semibold text-[#0F2D46]">Ajustements événementiels (% métier)</button>
                <button type="button" data-onboarding="forecast-summary" onClick={openSummary} className="rounded-xl border border-[#E2E0D8] px-3 py-2 text-sm font-semibold text-[#0F2D46]">Synthèse exécutive</button>
                <GuidedSpotlight
                  tipId="forecast-plan"
                  target={adjustedDone ? 'forecast-summary' : 'forecast-adjust'}
                  title={adjustedDone ? 'Ouvrir la synthèse exécutive' : 'Tester un ajustement'}
                  why={adjustedDone
                    ? 'La synthèse d’une page résume volumes, ETP et couverture pour le comité de pilotage.'
                    : 'Basculez un férié ou appliquez un choc +/- % pour voir l’impact immédiat sur le plan.'}
                  active={Boolean(onboarding?.current === 'plan_adjusted_exported' && step === 3)}
                />
                <button type="button" onClick={() => void exportBook()} className="rounded-xl border border-[#E2E0D8] px-3 py-2 text-sm font-semibold text-[#0F2D46]">Exporter en Excel</button>
                <button type="button" onClick={() => void exportSlides()} className="rounded-xl border border-[#E2E0D8] px-3 py-2 text-sm font-semibold text-[#0F2D46]">Exporter en PowerPoint</button>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <div className="inline-grid grid-flow-col rounded-full border border-[#E2E0D8] p-1">
                {(['day', 'week', 'month'] as const).map((value) => (
                  <button key={value} type="button" onClick={() => setGrain(value)} className={`rounded-full px-3 py-1 text-sm ${grain === value ? 'bg-[#F4C430] font-semibold text-[#0F2D46]' : 'text-[#0F2D46]'}`}>
                    {value === 'day' ? 'Jour' : value === 'week' ? 'Semaine' : 'Mois'}
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-2 text-sm text-[#0F2D46]">
                <input type="checkbox" checked={hideClosed} onChange={(event) => setHideClosed(event.target.checked)} />
                Masquer les fériés chômés
              </label>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead className="border-b border-[#E2E0D8] text-xs font-semibold uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="sticky left-0 z-10 bg-white px-3 py-3">Période</th>
                    <th className="px-3 py-3">Volume prévu</th>
                    <th className="px-3 py-3">ETP requis</th>
                    <th className="px-3 py-3">Capacité nette</th>
                    <th className="px-3 py-3">Écart ETP</th>
                    <th className="px-3 py-3">Taux de couverture (%)</th>
                  </tr>
                </thead>
                <tbody>
                  {table.map((row) => {
                    const rowTone = coverTone(row.couverture == null ? null : row.couverture / 100)
                    const gap = row.ecart
                    const iso = frToIso(row.periode)
                    return (
                      <tr key={row.periode} className="border-b border-[#E2E0D8] last:border-0">
                        <td className="sticky left-0 z-10 bg-white px-3 py-3 font-medium text-[#0F2D46]">
                          {row.periode}
                          {row.ferie ? (
                            <button
                              type="button"
                              onClick={() => {
                                if (grain !== 'day') return
                                const nextClosed = !row.ferie?.chome
                                const ids = skillTab === 'all' ? skills.map((skill) => skill.id) : [skillTab]
                                setClosedChoice((current) => {
                                  const copy = { ...current }
                                  for (const id of ids) copy[`${id}|${iso}`] = nextClosed
                                  return copy
                                })
                                markAdjustment()
                              }}
                              className="ml-2 rounded-full bg-[#F4C430]/40 px-2 py-0.5 text-xs font-semibold text-[#0F2D46]"
                              data-onboarding="forecast-holiday"
                            >
                              {row.ferie.chome ? `Férié · Chômé` : `Férié · Travaillé`}
                            </button>
                          ) : null}
                        </td>
                        <td className="px-3 py-3">{formatNumber(row.volumeAjuste)}</td>
                        <td className="px-3 py-3">{formatNumber(row.etpRequis, 2)}</td>
                        <td className="px-3 py-3">{row.etpPlanifie == null ? '—' : formatNumber(row.etpPlanifie, 2)}</td>
                        <td className={`px-3 py-3 ${gap != null && gap < -0.05 ? 'text-rose-700' : 'text-[#0F2D46]'}`}>{gap == null ? '—' : formatNumber(gap, 2)}</td>
                        <td className="px-3 py-3"><span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${rowTone.className}`}>{row.couverture == null ? '—' : `${formatNumber(row.couverture, 1)} %`}</span></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </section>
      ) : null}

      <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls,text/csv" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file) void onFile(file); event.target.value = '' }} />

      <div className="fixed inset-x-0 bottom-0 z-20 flex items-center justify-between border-t border-[#E2E0D8] bg-white px-6 py-3 md:left-64">
        <button type="button" disabled={step === 0} onClick={() => setStep((current) => Math.max(0, current - 1))} className="rounded-xl border border-[#E2E0D8] px-4 py-2 text-sm font-semibold text-[#0F2D46] disabled:opacity-40">Retour</button>
        <button
          type="button"
          disabled={calculating}
          onClick={() => {
            if (step < 2) {
              setStep((current) => current + 1)
              return
            }
            if (step === 2) {
              setStep(3)
              void runForecast()
              return
            }
            void recalculate()
          }}
          className="rounded-xl bg-[#F4C430] px-4 py-2 text-sm font-semibold text-[#0F2D46] disabled:opacity-50"
        >
          {calculating ? 'Calcul Python…' : step === 3 ? 'Recalculer' : 'Étape suivante'}
        </button>
      </div>

      {modal === 'events' ? (
        <div className="fixed inset-0 z-40 flex items-start justify-center bg-[#0F2D46]/40 p-4">
          <section className="mt-12 max-h-[80vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#E2E0D8] bg-white p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-[#0F2D46]">Ajustements événementiels</h2>
              <button type="button" onClick={() => setModal(null)} className="text-sm font-semibold text-[#0F2D46]">Fermer</button>
            </div>
            <p className="mt-2 text-sm text-slate-500">Choc en +/- % sur une semaine ou un mois. Le volume et l’ETP Python sont mis à l’échelle, sans recalcul local.</p>
            <ul className="mt-3 grid gap-2">
              {periodesAjustables(
                consoliderPlans((remote?.plans ?? []).map((skillPlan) => skillPlan.lignes.map((line) => ({
                  date: isoToFr(line.date),
                  volume_prevu: line.volume_prevu,
                  etp_moyen_requis: line.etp_moyen_requis,
                })))),
                chocs,
              ).map((periode) => (
                <li key={periode.cle} className="grid grid-cols-[1fr_7rem] items-center gap-3 rounded-xl bg-[#F7F6F1] px-3 py-2 text-sm text-[#0F2D46]">
                  <span>
                    <span className="font-semibold">{periode.libelle}</span>
                    <span className="mt-0.5 block text-xs text-slate-500">{formatNumber(periode.volumeBrut)} → {formatNumber(periode.volumeAjuste)}</span>
                  </span>
                  <input
                    value={chocs[periode.cle] ?? ''}
                    onChange={(event) => {
                      if (!saisiePourcentageValide(event.target.value)) return
                      setChocs((current) => ({ ...current, [periode.cle]: event.target.value }))
                      if (event.target.value.trim()) markAdjustment()
                    }}
                    placeholder="+/- %"
                    className={fieldClass}
                    inputMode="decimal"
                  />
                </li>
              ))}
            </ul>
          </section>
        </div>
      ) : null}
      {modal === 'summary' ? (
        <div className="fixed inset-0 z-40 flex items-start justify-center bg-[#0F2D46]/40 p-4">
          <section className="mt-12 w-full max-w-lg rounded-2xl border border-[#E2E0D8] bg-white p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-[#0F2D46]">Synthèse exécutive</h2>
              <button type="button" onClick={() => setModal(null)} className="text-sm font-semibold text-[#0F2D46]">Fermer</button>
            </div>
            <pre className="mt-3 whitespace-pre-wrap rounded-2xl bg-[#F7F6F1] p-4 text-sm text-[#0F2D46]">{summary}</pre>
            <button type="button" onClick={() => void navigator.clipboard.writeText(summary)} className="mt-3 rounded-xl bg-[#F4C430] px-4 py-2 text-sm font-semibold text-[#0F2D46]">Copier</button>
          </section>
        </div>
      ) : null}
    </div>
  )
}
