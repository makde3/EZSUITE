'use client'

import { useState, type FormEvent } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { getBrowserSupabase } from '@/lib/supabase/browser'

type Mode = 'sign-in' | 'sign-up'

function safeNext(value: string | null) {
  if (!value || !value.startsWith('/dashboard') || value.startsWith('//')) {
    return '/dashboard/data-hub'
  }
  return value
}

function authMessage(message: string) {
  const lower = message.toLowerCase()
  if (lower.includes('invalid login credentials')) return 'E-mail ou mot de passe incorrect.'
  if (lower.includes('email not confirmed')) return 'Confirmez votre adresse e-mail avant de vous connecter.'
  if (lower.includes('user already registered') || lower.includes('already been registered')) {
    return 'Un compte existe déjà avec cet e-mail.'
  }
  return message
}

export function LoginForm() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [mode, setMode] = useState<Mode>('sign-in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const configured = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  )

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setNotice(null)

    const trimmedEmail = email.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Indiquez une adresse e-mail valide.')
      return
    }
    if (password.length < 6) {
      setError('Le mot de passe doit contenir au moins 6 caractères.')
      return
    }
    if (mode === 'sign-up' && password !== confirmPassword) {
      setError('Les deux mots de passe ne correspondent pas.')
      return
    }

    const supabase = getBrowserSupabase()
    if (!supabase) {
      setError('Supabase n’est pas configuré.')
      return
    }

    setBusy(true)
    try {
      if (mode === 'sign-up') {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: trimmedEmail,
          password,
        })
        if (signUpError) throw new Error(authMessage(signUpError.message))
        if (!data.session) {
          setNotice('Compte créé. Ouvrez le lien reçu par e-mail pour activer la connexion.')
          setMode('sign-in')
          return
        }
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: trimmedEmail,
          password,
        })
        if (signInError) throw new Error(authMessage(signInError.message))
      }

      router.replace(safeNext(searchParams.get('next')))
      router.refresh()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Connexion impossible.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md items-center px-5 py-10">
      <section className="w-full rounded-3xl border border-line bg-card p-6 shadow-card">
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#0F2D46]">
          <span className="h-2 w-2 rounded-full bg-[#F4C430]" aria-hidden />
          E-Z Suite
        </p>
        <h1 className="mt-1 text-2xl font-bold text-[#0F2D46]">
          {mode === 'sign-in' ? 'Connexion' : 'Inscription'}
        </h1>
        <p className="mt-2 text-sm text-muted">
          E-mail et mot de passe, via Supabase Auth.
        </p>

        <div className="mt-5 inline-grid grid-flow-col rounded-full border border-[#E2E0D8] bg-white p-1">
          <button
            type="button"
            onClick={() => {
              setMode('sign-in')
              setError(null)
              setNotice(null)
            }}
            className={`rounded-full px-3 py-1.5 text-sm ${mode === 'sign-in' ? 'bg-[#F4C430] font-semibold text-[#0F2D46]' : 'text-[#0F2D46]'}`}
          >
            Connexion
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('sign-up')
              setError(null)
              setNotice(null)
            }}
            className={`rounded-full px-3 py-1.5 text-sm ${mode === 'sign-up' ? 'bg-[#F4C430] font-semibold text-[#0F2D46]' : 'text-[#0F2D46]'}`}
          >
            Inscription
          </button>
        </div>

        {!configured ? (
          <p className="mt-5 rounded-2xl border border-[#e7d3b0] bg-[#f8ead7] px-4 py-3 text-sm text-[#6a4314]">
            Supabase n’est pas configuré. Renseignez NEXT_PUBLIC_SUPABASE_URL et NEXT_PUBLIC_SUPABASE_ANON_KEY.
          </p>
        ) : null}
        {error ? (
          <p className="mt-5 rounded-2xl bg-[#f8e6e4] px-4 py-3 text-sm text-[#8d2b2b]">{error}</p>
        ) : null}
        {notice ? (
          <p className="mt-5 rounded-2xl bg-[#e5f4ef] px-4 py-3 text-sm text-[#0c5c48]">{notice}</p>
        ) : null}

        <form className="mt-5 grid gap-4" onSubmit={(event) => void submit(event)}>
          <label className="grid gap-1 text-sm">
            Adresse e-mail
            <Input
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              disabled={!configured || busy}
            />
          </label>
          <label className="grid gap-1 text-sm">
            Mot de passe
            <Input
              type="password"
              autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
              minLength={6}
              disabled={!configured || busy}
            />
          </label>
          {mode === 'sign-up' ? (
            <label className="grid gap-1 text-sm">
              Confirmer le mot de passe
              <Input
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
                minLength={6}
                disabled={!configured || busy}
              />
            </label>
          ) : null}
          <Button type="submit" disabled={!configured || busy}>
            {mode === 'sign-in' ? 'Se connecter' : 'Créer un compte'}
          </Button>
        </form>
      </section>
    </main>
  )
}
