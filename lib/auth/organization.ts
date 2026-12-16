import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'

export function slugifyCompanyName(name: string) {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63)
}

function isSlugTaken(code: string | undefined, message: string) {
  return code === '23505' || /organizations_slug_key|duplicate key/i.test(message)
}

export async function createCompany(supabase: SupabaseClient<Database>, name: string) {
  const trimmed = name.trim()
  const base = slugifyCompanyName(trimmed)
  if (trimmed.length < 2 || base.length < 2) {
    throw new Error('Le nom doit contenir au moins 2 lettres ou chiffres.')
  }

  let lastMessage = 'Ce nom d’entreprise est déjà utilisé.'
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const suffix = attempt === 0 ? '' : `-${attempt + 1}`
    const slug = `${base.slice(0, 63 - suffix.length)}${suffix}`
    const { data, error } = await supabase.rpc('create_organization_onboarding', {
      p_name: trimmed,
      p_slug: slug,
    })

    if (!error && data) return data.id
    if (error && isSlugTaken(error.code, error.message)) {
      lastMessage = 'Ce nom d’entreprise est déjà utilisé.'
      continue
    }
    throw new Error(error?.message ?? 'Création de l’entreprise impossible.')
  }

  throw new Error(lastMessage)
}
