'use client'

import { useEffect, useState } from 'react'
import type { HubAccess } from '@/components/data-hub/access'
import type { ImportBatch } from '@/types/database'

const SOURCE_LABEL = {
  csv: 'Fichier',
  manual: 'Saisie',
  api: 'API',
} as const

function formatStamp(value: string) {
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value))
}

export function ImportJournal({
  access,
  revision,
}: {
  access: HubAccess
  revision: number
}) {
  const [rows, setRows] = useState<ImportBatch[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!access.supabase || !access.organizationId) {
      setRows([])
      return
    }
    let cancelled = false
    access.supabase
      .from('import_batches')
      .select('id, organization_id, source_type, file_name, rows_processed, agents_auto_created, created_at, created_by')
      .eq('organization_id', access.organizationId)
      .order('created_at', { ascending: false })
      .limit(8)
      .then(({ data, error: readError }) => {
        if (cancelled) return
        if (readError) setError(readError.message)
        else {
          setError(null)
          setRows(data ?? [])
        }
      })
    return () => {
      cancelled = true
    }
  }, [access.supabase, access.organizationId, revision])

  return (
    <section className="mt-6 rounded-3xl border border-line bg-card p-5 shadow-card">
      <h2 className="text-sm font-medium">Journal des derniers imports</h2>
      {error ? <p className="mt-3 text-sm text-[#8d2b2b]">{error}</p> : null}
      {!access.organizationId ? (
        <p className="mt-3 text-sm text-muted">Le journal s’affichera une fois une organisation connectée.</p>
      ) : rows.length === 0 ? (
        <p className="mt-3 text-sm text-muted">Aucun import pour le moment.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted">
              <tr>
                <th className="py-2 font-medium">Quand</th>
                <th className="py-2 font-medium">Source</th>
                <th className="py-2 font-medium">Fichier</th>
                <th className="py-2 text-right font-medium">Lignes</th>
                <th className="py-2 text-right font-medium">Agents créés</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t border-line">
                  <td className="py-2">{formatStamp(row.created_at)}</td>
                  <td className="py-2">{SOURCE_LABEL[row.source_type]}</td>
                  <td className="py-2">{row.file_name ?? '—'}</td>
                  <td className="py-2 text-right font-mono">{row.rows_processed}</td>
                  <td className="py-2 text-right font-mono">{row.agents_auto_created}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
