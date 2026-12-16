'use client'

import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Drawer } from '@/components/people/drawer'
import { deleteTeam, saveTeam, type PeopleClient, type PeopleTeam } from '@/lib/people/data'
import { parseEmail } from '@/lib/people/hr-file'

export function TeamsDrawer({
  supabase,
  organizationId,
  teams,
  canWrite,
  onClose,
  onChanged,
}: {
  supabase: PeopleClient
  organizationId: string
  teams: PeopleTeam[]
  canWrite: boolean
  onClose: () => void
  onChanged: () => Promise<void>
}) {
  const [name, setName] = useState('')
  const [managerName, setManagerName] = useState('')
  const [managerEmail, setManagerEmail] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  function beginEdit(team: PeopleTeam) {
    setEditingId(team.id)
    setName(team.name)
    setManagerName(team.managerName ?? '')
    setManagerEmail(team.managerEmail ?? '')
    setError(null)
  }

  function resetForm() {
    setEditingId(null)
    setName('')
    setManagerName('')
    setManagerEmail('')
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed || trimmed.length > 160) {
      setError('Le nom d’équipe est obligatoire (160 caractères maximum).')
      return
    }
    const duplicate = teams.some(
      (team) => team.id !== editingId && team.name.toLocaleLowerCase('fr') === trimmed.toLocaleLowerCase('fr'),
    )
    if (duplicate) {
      setError('Une équipe porte déjà ce nom.')
      return
    }
    const email = parseEmail(managerEmail)
    if (email === undefined) {
      setError('E-mail du manager invalide.')
      return
    }
    const manager = managerName.trim()
    if (manager.length > 160) {
      setError('Le nom du manager est trop long.')
      return
    }

    setBusy(true)
    setError(null)
    try {
      await saveTeam(supabase, {
        organizationId,
        id: editingId,
        code: null,
        name: trimmed,
        managerName: manager || null,
        managerEmail: email,
      })
      resetForm()
      await onChanged()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Enregistrement impossible.')
    } finally {
      setBusy(false)
    }
  }

  async function remove(teamId: string) {
    setBusy(true)
    setError(null)
    try {
      await deleteTeam(supabase, organizationId, teamId)
      setConfirmId(null)
      if (editingId === teamId) resetForm()
      await onChanged()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Suppression impossible.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Drawer title="Équipes" subtitle="Nom, manager et e-mail" onClose={onClose}>
      <div className="grid gap-5">
        {error ? <p className="rounded-2xl bg-[#f8e6e4] px-4 py-3 text-sm text-[#8d2b2b]">{error}</p> : null}
        <form className="grid gap-3 rounded-2xl border border-line bg-card p-4" onSubmit={(event) => void submit(event)}>
          <p className="text-sm font-medium">{editingId ? 'Modifier l’équipe' : 'Nouvelle équipe'}</p>
          <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Nom" disabled={!canWrite} />
          <Input
            value={managerName}
            onChange={(event) => setManagerName(event.target.value)}
            placeholder="Manager"
            disabled={!canWrite}
          />
          <Input
            type="email"
            value={managerEmail}
            onChange={(event) => setManagerEmail(event.target.value)}
            placeholder="E-mail du manager"
            disabled={!canWrite}
          />
          <div className="flex justify-end gap-2">
            {editingId ? (
              <Button type="button" variant="secondary" onClick={resetForm}>
                Annuler
              </Button>
            ) : null}
            <Button type="submit" disabled={!canWrite || busy}>
              {editingId ? 'Enregistrer' : 'Créer l’équipe'}
            </Button>
          </div>
        </form>

        <ul className="grid gap-2">
          {teams.length === 0 ? <li className="text-sm text-muted">Aucune équipe pour le moment.</li> : null}
          {teams.map((team) => (
            <li key={team.id} className="rounded-2xl border border-line bg-card px-4 py-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-medium">{team.name}</p>
                  <p className="mt-1 text-xs text-muted">
                    {team.managerName || 'Manager non renseigné'}
                    {team.managerEmail ? ` · ${team.managerEmail}` : ''}
                  </p>
                </div>
                {canWrite ? (
                  <div className="flex gap-2">
                    <Button type="button" variant="secondary" size="sm" onClick={() => beginEdit(team)}>
                      Modifier
                    </Button>
                    {confirmId === team.id ? (
                      <Button type="button" variant="danger" size="sm" disabled={busy} onClick={() => void remove(team.id)}>
                        Confirmer
                      </Button>
                    ) : (
                      <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmId(team.id)}>
                        Supprimer
                      </Button>
                    )}
                  </div>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </Drawer>
  )
}
