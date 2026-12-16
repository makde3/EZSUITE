'use client'

import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/people/modal'
import { createAgent, type PeopleClient, type PeopleTeam } from '@/lib/people/data'
import { todayIso } from '@/lib/people/dates'
import { parseEmail, parseHours } from '@/lib/people/hr-file'
import { controlClass } from '@/lib/people/labels'

export function NewAgentDialog({
  supabase,
  organizationId,
  teams,
  onClose,
  onCreated,
}: {
  supabase: PeopleClient
  organizationId: string
  teams: PeopleTeam[]
  onClose: () => void
  onCreated: () => Promise<void>
}) {
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [hours, setHours] = useState('35')
  const [teamId, setTeamId] = useState('')
  const [status, setStatus] = useState<'active' | 'onboarding'>('active')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const trimmedCode = code.trim()
    const trimmedName = name.trim()
    const parsedEmail = parseEmail(email)
    const parsedHours = parseHours(hours, Number.NaN)
    if (!trimmedCode || trimmedCode.length > 64) {
      setError('Le matricule est obligatoire (64 caractères maximum).')
      return
    }
    if (!trimmedName || trimmedName.length > 200) {
      setError('Le nom est obligatoire (200 caractères maximum).')
      return
    }
    if (parsedEmail === undefined) {
      setError('E-mail invalide.')
      return
    }
    if (parsedHours == null || Number.isNaN(parsedHours)) {
      setError('Le contrat hebdomadaire doit être supérieur à 0 h et d’au plus 80 h.')
      return
    }

    setBusy(true)
    setError(null)
    try {
      await createAgent(supabase, {
        organizationId,
        code: trimmedCode,
        name: trimmedName,
        email: parsedEmail,
        hours: parsedHours,
        status,
        teamId: teamId || null,
        startDate: todayIso(),
      })
      await onCreated()
      onClose()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Création impossible.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Nouvel agent" onClose={onClose}>
      <form className="grid gap-3" onSubmit={(event) => void submit(event)}>
        {error ? <p className="rounded-2xl bg-[#f8e6e4] px-4 py-3 text-sm text-[#8d2b2b]">{error}</p> : null}
        <label className="grid gap-1 text-sm">
          Matricule
          <Input value={code} onChange={(event) => setCode(event.target.value)} required maxLength={64} />
        </label>
        <label className="grid gap-1 text-sm">
          Nom
          <Input value={name} onChange={(event) => setName(event.target.value)} required maxLength={200} />
        </label>
        <label className="grid gap-1 text-sm">
          E-mail
          <Input type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
        </label>
        <label className="grid gap-1 text-sm">
          Contrat hebdomadaire (h)
          <Input value={hours} onChange={(event) => setHours(event.target.value)} inputMode="decimal" />
        </label>
        <label className="grid gap-1 text-sm">
          Équipe initiale
          <select className={controlClass} value={teamId} onChange={(event) => setTeamId(event.target.value)}>
            <option value="">Sans équipe</option>
            {teams.map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          Statut
          <select
            className={controlClass}
            value={status}
            onChange={(event) => setStatus(event.target.value as 'active' | 'onboarding')}
          >
            <option value="active">Actif</option>
            <option value="onboarding">Intégration</option>
          </select>
        </label>
        <div className="mt-2 flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" disabled={busy}>
            Créer l’agent
          </Button>
        </div>
      </form>
    </Modal>
  )
}
