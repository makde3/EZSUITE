'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { saveTeam, type PeopleCatalog, type PeopleClient } from '@/lib/people/data'
import { controlClass } from '@/lib/people/labels'

export function NomenclatureTab({
  supabase,
  organizationId,
  catalog,
  canWrite,
  onChanged,
}: {
  supabase: PeopleClient
  organizationId: string
  catalog: PeopleCatalog
  canWrite: boolean
  onChanged: () => Promise<void>
}) {
  const [prefix, setPrefix] = useState('AGT-')
  const [teamCode, setTeamCode] = useState('')
  const [teamName, setTeamName] = useState('')
  const [skillCode, setSkillCode] = useState('')
  const [skillName, setSkillName] = useState('')
  const [activityId, setActivityId] = useState(catalog.activities[0]?.id ?? '')
  const [flowCode, setFlowCode] = useState('')
  const [flowName, setFlowName] = useState('')
  const [productive, setProductive] = useState(false)
  const [codes, setCodes] = useState<{ id: string; code: string; name: string; productive: boolean }[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      const [org, flows] = await Promise.all([
        supabase.from('organizations').select('employee_prefix').eq('id', organizationId).single(),
        supabase.from('wfm_activity_codes').select('id, code, name, is_productive').eq('organization_id', organizationId).order('code'),
      ])
      if (cancelled) return
      if (org.data?.employee_prefix) setPrefix(org.data.employee_prefix)
      setCodes(
        (flows.data ?? []).map((row) => ({
          id: row.id,
          code: row.code,
          name: row.name,
          productive: row.is_productive,
        })),
      )
      if (org.error || flows.error) setError(org.error?.message ?? flows.error?.message ?? null)
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [organizationId, supabase])

  async function savePrefix() {
    const { error: saveError } = await supabase
      .from('organizations')
      .update({ employee_prefix: prefix.trim() })
      .eq('id', organizationId)
    setError(saveError?.message ?? null)
  }

  async function createTeam() {
    try {
      await saveTeam(supabase, {
        organizationId,
        id: null,
        code: teamCode.trim() || null,
        name: teamName.trim(),
        managerName: null,
        managerEmail: null,
      })
      setTeamCode('')
      setTeamName('')
      await onChanged()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Équipe impossible.')
    }
  }

  async function createSkill() {
    const { error: saveError } = await supabase.from('skills').insert({
      organization_id: organizationId,
      activity_id: activityId,
      code: skillCode.trim(),
      name: skillName.trim(),
    })
    if (saveError) {
      setError(saveError.message)
      return
    }
    setSkillCode('')
    setSkillName('')
    await onChanged()
  }

  async function createFlow() {
    const { error: saveError } = await supabase.from('wfm_activity_codes').insert({
      organization_id: organizationId,
      code: flowCode.trim(),
      name: flowName.trim(),
      is_productive: productive,
    })
    if (saveError) {
      setError(saveError.message)
      return
    }
    setFlowCode('')
    setFlowName('')
    const { data } = await supabase
      .from('wfm_activity_codes')
      .select('id, code, name, is_productive')
      .eq('organization_id', organizationId)
      .order('code')
    setCodes((data ?? []).map((row) => ({ id: row.id, code: row.code, name: row.name, productive: row.is_productive })))
  }

  return (
    <div className="mt-6 grid gap-4 lg:grid-cols-2">
      {error ? <p className="lg:col-span-2 rounded-2xl bg-[#f8e6e4] px-4 py-3 text-sm text-[#8d2b2b]">{error}</p> : null}
      <section className="rounded-3xl border border-line bg-card p-5">
        <h2 className="font-display text-lg font-semibold">Préfixe matricule</h2>
        <div className="mt-3 flex gap-2">
          <Input value={prefix} onChange={(event) => setPrefix(event.target.value)} disabled={!canWrite} />
          <Button type="button" disabled={!canWrite} onClick={() => void savePrefix()}>
            Enregistrer
          </Button>
        </div>
      </section>
      <section className="rounded-3xl border border-line bg-card p-5">
        <h2 className="font-display text-lg font-semibold">Équipes</h2>
        <div className="mt-3 grid gap-2">
          {catalog.teams.map((team) => (
            <p key={team.id} className="text-sm">
              <span className="font-mono">{team.code || '—'}</span> · {team.name}
            </p>
          ))}
          <Input value={teamCode} onChange={(event) => setTeamCode(event.target.value)} placeholder="Code équipe" disabled={!canWrite} />
          <Input value={teamName} onChange={(event) => setTeamName(event.target.value)} placeholder="Nom" disabled={!canWrite} />
          <Button type="button" disabled={!canWrite || !teamName.trim()} onClick={() => void createTeam()}>
            Créer l’équipe
          </Button>
        </div>
      </section>
      <section className="rounded-3xl border border-line bg-card p-5">
        <h2 className="font-display text-lg font-semibold">Skills</h2>
        <div className="mt-3 grid gap-2">
          {catalog.skills.map((skill) => (
            <p key={skill.id} className="text-sm">
              <span className="font-mono">{skill.code}</span> · {skill.name}
            </p>
          ))}
          <Input value={skillCode} onChange={(event) => setSkillCode(event.target.value)} placeholder="Code skill" disabled={!canWrite} />
          <Input value={skillName} onChange={(event) => setSkillName(event.target.value)} placeholder="Nom" disabled={!canWrite} />
          <select className={controlClass} value={activityId} onChange={(event) => setActivityId(event.target.value)}>
            {catalog.activities.map((activity) => (
              <option key={activity.id} value={activity.id}>
                {activity.name}
              </option>
            ))}
          </select>
          <Button type="button" disabled={!canWrite || !skillCode.trim() || !activityId} onClick={() => void createSkill()}>
            Créer le skill
          </Button>
        </div>
      </section>
      <section className="rounded-3xl border border-line bg-card p-5">
        <h2 className="font-display text-lg font-semibold">Codes productifs et hors-flux</h2>
        <ul className="mt-3 grid gap-1 text-sm">
          {codes.map((code) => (
            <li key={code.id}>
              <span className="font-mono">{code.code}</span> · {code.name} · {code.productive ? 'Productif' : 'Démarque'}
            </li>
          ))}
        </ul>
        <div className="mt-3 grid gap-2">
          <Input value={flowCode} onChange={(event) => setFlowCode(event.target.value)} placeholder="ENT" disabled={!canWrite} />
          <Input value={flowName} onChange={(event) => setFlowName(event.target.value)} placeholder="Entrée en service" disabled={!canWrite} />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={productive} onChange={(event) => setProductive(event.target.checked)} />
            Productif
          </label>
          <Button type="button" disabled={!canWrite || !flowCode.trim() || !flowName.trim()} onClick={() => void createFlow()}>
            Ajouter le code
          </Button>
        </div>
      </section>
    </div>
  )
}
