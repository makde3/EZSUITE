'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { createCompany, slugifyCompanyName } from '@/lib/auth/organization'
import { getBrowserSupabase } from '@/lib/supabase/browser'

export function CreateCompany() {
  const router = useRouter()
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const slug = slugifyCompanyName(name.trim())

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    const supabase = getBrowserSupabase()
    if (!supabase) {
      setError('Supabase n’est pas configuré.')
      return
    }

    setBusy(true)
    try {
      const { data, error: userError } = await supabase.auth.getUser()
      if (userError || !data.user) throw new Error('Session introuvable.')
      await createCompany(supabase, name)
      router.refresh()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Création impossible.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="mx-auto flex min-h-[calc(100vh-4rem)] w-full max-w-lg items-center px-5 py-10">
      <section className="w-full rounded-3xl border border-line bg-card p-6 shadow-card">
        <p className="font-mono text-xs uppercase tracking-[0.16em] text-accent">EZ Suite</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Créer mon entreprise</h1>
        <p className="mt-2 text-sm text-muted">
          Vous en serez le propriétaire. Les activités Voix, Chat, Mail et Back-Office sont créées avec elle.
        </p>

        {error ? (
          <p className="mt-5 rounded-2xl bg-[#f8e6e4] px-4 py-3 text-sm text-[#8d2b2b]">{error}</p>
        ) : null}

        <form className="mt-5 grid gap-4" onSubmit={(event) => void submit(event)}>
          <label className="grid gap-1 text-sm">
            Nom de l’entreprise
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Acme Service Client"
              required
              maxLength={160}
              disabled={busy}
            />
          </label>
          <p className="text-xs text-muted">
            Identifiant : <span className="font-mono">{slug || '—'}</span>
          </p>
          <Button type="submit" disabled={busy || slug.length < 2}>
            Créer mon entreprise
          </Button>
        </form>
      </section>
    </main>
  )
}
