'use client'

import { useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { PerfCatalog } from '@/components/perf/types'
import type { Database } from '@/types/database'

export function BrandView({
  supabase,
  organizationId,
  catalog,
  canAdmin,
  onChanged,
}: {
  supabase: SupabaseClient<Database>
  organizationId: string
  catalog: PerfCatalog
  canAdmin: boolean
  onChanged: () => Promise<void>
}) {
  const [primary, setPrimary] = useState(catalog.brand.primary)
  const [secondary, setSecondary] = useState(catalog.brand.secondary)
  const [logo, setLogo] = useState(catalog.brand.logo)
  const [error, setError] = useState<string | null>(null)

  async function save() {
    const { error: saveError } = await supabase
      .from('organizations')
      .update({ brand_primary_color: primary, brand_secondary_color: secondary, brand_logo_data_url: logo })
      .eq('id', organizationId)
    if (saveError) setError(saveError.message)
    else await onChanged()
  }

  return (
    <div className="mt-6 grid gap-4 lg:grid-cols-2">
      {error ? <p className="lg:col-span-2 rounded-2xl bg-[#f8e6e4] px-4 py-3 text-sm text-[#8d2b2b]">{error}</p> : null}
      <section className="rounded-2xl border border-[#E2E0D8] bg-white p-5">
        <h2 className="text-lg font-bold text-[#0F2D46]">Kit marque</h2>
        <label className="mt-3 grid gap-1 text-sm">
          Logo
          <input
            type="file"
            accept="image/*"
            disabled={!canAdmin}
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (!file) return
              const reader = new FileReader()
              reader.onload = () => setLogo(typeof reader.result === 'string' ? reader.result : null)
              reader.readAsDataURL(file)
            }}
          />
        </label>
        <label className="mt-3 flex items-center gap-3 text-sm">
          Principale
          <input type="color" value={primary} disabled={!canAdmin} onChange={(event) => setPrimary(event.target.value)} />
          <span className="font-mono text-xs">{primary}</span>
        </label>
        <label className="mt-3 flex items-center gap-3 text-sm">
          Secondaire
          <input type="color" value={secondary} disabled={!canAdmin} onChange={(event) => setSecondary(event.target.value)} />
          <span className="font-mono text-xs">{secondary}</span>
        </label>
        <button type="button" disabled={!canAdmin} onClick={() => void save()} className="mt-4 rounded-xl bg-[#F4C430] px-4 py-2 text-sm font-semibold text-[#0F2D46] hover:brightness-95 disabled:opacity-50">
          Enregistrer
        </button>
      </section>
      <article className="rounded-2xl border border-[#E2E0D8] bg-white p-5" style={{ borderTop: `8px solid ${primary}` }}>
        {logo ? <img src={logo} alt="Logo de l'organisation" className="h-12 object-contain" /> : <p className="text-xs text-slate-400">Aperçu sans logo</p>}
        <h2 className="mt-3 text-xl font-bold" style={{ color: primary }}>Reporting</h2>
        <p className="mt-1 text-sm text-slate-500">La carte d'impression reprend ces couleurs.</p>
        <span className="mt-4 inline-flex rounded-full px-3 py-1 text-xs font-semibold" style={{ background: secondary, color: primary }}>Accent</span>
      </article>
    </div>
  )
}
