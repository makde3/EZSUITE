'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/people/modal'
import { importHrRoster, type PeopleClient } from '@/lib/people/data'
import { readHrFile, type HrIssue, type HrRow } from '@/lib/people/hr-file'

export function HrImportDialog({
  supabase,
  organizationId,
  onClose,
  onImported,
}: {
  supabase: PeopleClient
  organizationId: string
  onClose: () => void
  onImported: () => Promise<void>
}) {
  const [fileName, setFileName] = useState('')
  const [rows, setRows] = useState<HrRow[]>([])
  const [issues, setIssues] = useState<HrIssue[]>([])
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function acceptFile(file: File) {
    setError(null)
    setNotice(null)
    setBusy(true)
    try {
      const parsed = await readHrFile(file)
      setFileName(parsed.fileName)
      setRows(parsed.rows)
      setIssues(parsed.issues)
    } catch (caught) {
      setRows([])
      setIssues([])
      setError(caught instanceof Error ? caught.message : 'Fichier illisible.')
    } finally {
      setBusy(false)
    }
  }

  async function commit() {
    if (rows.length === 0) return
    setBusy(true)
    setError(null)
    try {
      const result = await importHrRoster(supabase, organizationId, rows)
      await onImported()
      const extra = result.failures.length > 0 ? ` ${result.failures.length} affectation(s) en échec.` : ''
      setNotice(`${result.upserted} fiche(s) enregistrée(s), ${result.assigned} affectation(s).${extra}`)
      if (result.failures.length > 0) setIssues(result.failures.slice(0, 8).map((message, index) => ({ line: index + 1, message })))
      else setRows([])
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Import impossible.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Importer le référentiel RH" onClose={onClose}>
      <div className="grid gap-4">
        <p className="text-sm text-muted">
          CSV ou Excel, parsé dans le navigateur. Colonnes : matricule, nom, email, contrat_heures, equipe.
        </p>
        {error ? <p className="rounded-2xl bg-[#f8e6e4] px-4 py-3 text-sm text-[#8d2b2b]">{error}</p> : null}
        {notice ? <p className="rounded-2xl bg-[#e5f4ef] px-4 py-3 text-sm text-[#0c5c48]">{notice}</p> : null}
        <label className="inline-flex cursor-pointer">
          <input
            type="file"
            accept=".csv,.xlsx,.xls,text/csv"
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) void acceptFile(file)
              event.target.value = ''
            }}
          />
          <span className="rounded-full border border-line bg-card px-4 py-2 text-sm">Choisir un fichier</span>
        </label>
        {fileName ? (
          <p className="text-sm text-muted">
            {fileName} · {rows.length} ligne(s) valide(s)
            {issues.length > 0 ? ` · ${issues.length} alerte(s)` : ''}
          </p>
        ) : null}
        {issues.length > 0 ? (
          <ul className="grid max-h-40 gap-1 overflow-auto text-sm text-[#8a4b12]">
            {issues.slice(0, 8).map((issue) => (
              <li key={`${issue.line}-${issue.message}`}>
                {issue.line > 0 ? `Ligne ${issue.line} : ` : ''}
                {issue.message}
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Fermer
          </Button>
          <Button type="button" disabled={busy || rows.length === 0} onClick={() => void commit()}>
            Enregistrer le référentiel
          </Button>
        </div>
      </div>
    </Modal>
  )
}
