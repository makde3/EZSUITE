import { createBrowserClient } from '@supabase/ssr'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'

let browserClient: SupabaseClient<Database> | null | undefined

export function getBrowserSupabase() {
  if (typeof window === 'undefined') return null
  if (browserClient !== undefined) return browserClient

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !anonKey) {
    browserClient = null
    return browserClient
  }

  browserClient = createBrowserClient<Database>(url, anonKey)
  return browserClient
}
