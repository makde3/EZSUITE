'use client'

import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { HubAccess } from '@/components/data-hub/access'
import { generateApiKey, sha256Hex } from '@/lib/data-hub/api-key'
import type { OrgApiKey } from '@/types/database'

type ApiKeyRow = Pick<
  OrgApiKey,
  'id' | 'organization_id' | 'name' | 'key_prefix' | 'is_active' | 'last_used_at' | 'created_at'
>

function formatStamp(value: string | null) {
  if (!value) return '—'
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value))
}

export function ApiAccess({ access }: { access: HubAccess }) {
  const [keys, setKeys] = useState<ApiKeyRow[]>([])
  const [name, setName] = useState('')
  const [secret, setSecret] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [pendingRevoke, setPendingRevoke] = useState<string | null>(null)

  useEffect(() => {
    if (!access.supabase || !access.organizationId || !access.canAdmin) {
      setKeys([])
      return
    }
    let cancelled = false
    access.supabase
      .from('org_api_keys')
      .select('id, organization_id, name, key_prefix, is_active, last_used_at, created_at')
      .eq('organization_id', access.organizationId)
      .order('created_at', { ascending: false })
      .then(({ data, error: readError }) => {
        if (cancelled) return
        if (readError) setError(readError.message)
        else setKeys(data ?? [])
      })
    return () => {
      cancelled = true
    }
  }, [access.supabase, access.organizationId, access.canAdmin, secret])

  const curl = useMemo(() => {
    const origin = typeof window === 'undefined' ? 'https://ez-suite.example' : window.location.origin
    const token = secret ?? '<API_KEY>'
    return `curl -X POST "${origin}/api/v1/ingest" \\
  -H "Authorization: Bearer ${token}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "grain": "agent_daily",
    "deduplicate_state_times": true,
    "rows": [
      {
        "employee_code": "E100",
        "skill_code": "SAV-VOIX",
        "date": "2026-03-02",
        "handled_count": 40,
        "logged_time_sec": 25200
      }
    ]
  }'`
  }, [secret])

  async function createKey() {
    if (!access.supabase || !access.organizationId || !access.canAdmin) return
    const label = name.trim()
    if (!label) return
    setBusy(true)
    setError(null)
    try {
      const generated = generateApiKey()
      const keyHash = await sha256Hex(generated.raw)
      const { error: insertError } = await access.supabase.from('org_api_keys').insert({
        organization_id: access.organizationId,
        name: label,
        key_hash: keyHash,
        key_prefix: generated.prefix,
      })
      if (insertError) throw new Error(insertError.message)
      setSecret(generated.raw)
      setName('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Création impossible.')
    } finally {
      setBusy(false)
    }
  }

  async function revoke(id: string) {
    if (!access.supabase || !access.canAdmin) return
    setBusy(true)
    setError(null)
    const { error: updateError } = await access.supabase
      .from('org_api_keys')
      .update({ is_active: false })
      .eq('id', id)
    setBusy(false)
    setPendingRevoke(null)
    if (updateError) {
      setError(updateError.message)
      return
    }
    setKeys((current) => current.map((key) => (key.id === id ? { ...key, is_active: false } : key)))
  }

  async function copyCurl() {
    let copiedToClipboard = false
    try {
      await Promise.race([
        navigator.clipboard.writeText(curl),
        new Promise<never>((_, reject) => {
          window.setTimeout(() => reject(new Error('timeout')), 400)
        }),
      ])
      copiedToClipboard = true
    } catch {
      const area = document.createElement('textarea')
      area.value = curl
      area.setAttribute('readonly', '')
      area.style.position = 'fixed'
      area.style.left = '-9999px'
      document.body.appendChild(area)
      area.select()
      copiedToClipboard = document.execCommand('copy')
      area.remove()
    }

    if (!copiedToClipboard) {
      setError('Copie impossible depuis ce navigateur. Sélectionnez l’exemple.')
      return
    }

    setError(null)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1600)
  }

  return (
    <section className="rounded-3xl border border-line bg-card p-5 shadow-card">
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-56 flex-1 gap-1 text-xs text-muted">
          Nom de la clé
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Connecteur planning"
            disabled={!access.canAdmin}
          />
        </label>
        <Button
          type="button"
          disabled={!access.canAdmin || busy || name.trim() === ''}
          onClick={() => void createKey()}
        >
          Générer une clé API
        </Button>
      </div>
      <p className="mt-3 text-sm text-muted">
        {access.canAdmin
          ? 'La clé en clair n’est affichée qu’une fois. Seuls son préfixe et son empreinte SHA-256 sont conservés.'
          : access.organizationId
            ? 'Seuls un admin ou un owner peuvent générer ou révoquer une clé.'
            : 'La génération de clé demande une session admin.'}
      </p>

      {error ? <p className="mt-3 text-sm text-[#8d2b2b]">{error}</p> : null}

      {secret ? (
        <div className="mt-4 rounded-2xl bg-[#1c1915] p-4 text-accent-ink">
          <p className="text-xs uppercase tracking-[0.14em] text-[#d7c7a4]">Copiez-la maintenant</p>
          <p className="mt-2 break-all font-mono text-sm">{secret}</p>
          <Button
            type="button"
            variant="secondary"
            className="mt-3"
            onClick={() => {
              setSecret(null)
              setCopied(false)
            }}
          >
            J’ai copié la clé
          </Button>
        </div>
      ) : null}

      <div className="mt-5 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-muted">
            <tr>
              <th className="py-2 font-medium">Nom</th>
              <th className="py-2 font-medium">Préfixe</th>
              <th className="py-2 font-medium">État</th>
              <th className="py-2 font-medium">Dernier usage</th>
              <th className="py-2 font-medium" />
            </tr>
          </thead>
          <tbody>
            {!access.organizationId ? (
              <tr>
                <td colSpan={5} className="py-3 text-muted">
                  Connectez une organisation pour lister les clés.
                </td>
              </tr>
            ) : keys.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-3 text-muted">
                  Aucune clé pour cette organisation.
                </td>
              </tr>
            ) : (
              keys.map((key) => (
                <tr key={key.id} className="border-t border-line">
                  <td className="py-2">{key.name}</td>
                  <td className="py-2 font-mono text-xs">{key.key_prefix}</td>
                  <td className="py-2">{key.is_active ? 'Active' : 'Révoquée'}</td>
                  <td className="py-2">{formatStamp(key.last_used_at)}</td>
                  <td className="py-2 text-right">
                    {key.is_active && access.canAdmin ? (
                      pendingRevoke === key.id ? (
                        <Button type="button" variant="danger" size="sm" disabled={busy} onClick={() => void revoke(key.id)}>
                          Confirmer
                        </Button>
                      ) : (
                        <Button type="button" variant="ghost" size="sm" onClick={() => setPendingRevoke(key.id)}>
                          Révoquer
                        </Button>
                      )
                    ) : null}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="mt-5">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-medium">Exemple curl</h3>
          <Button type="button" variant="secondary" size="sm" onClick={() => void copyCurl()}>
            {copied ? 'Copié' : 'Copier'}
          </Button>
        </div>
        <pre className="mt-2 overflow-x-auto rounded-2xl bg-[#fbf8f2] p-4 font-mono text-xs leading-5 text-ink">
          {curl}
        </pre>
      </div>
    </section>
  )
}
