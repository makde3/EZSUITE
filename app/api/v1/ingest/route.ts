import { NextResponse } from 'next/server'
import { sha256Hex } from '@/lib/data-hub/api-key'
import { submitIngest } from '@/lib/data-hub/ingest'
import { ingestPayloadSchema } from '@/lib/ingest/schema'
import { createAdminClient } from '@/lib/supabase/admin'
import type { Json } from '@/types/database'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const header = request.headers.get('authorization') ?? ''
  const match = /^Bearer\s+(\S+)$/i.exec(header)
  if (!match) {
    return NextResponse.json({ error: 'Clé API absente.' }, { status: 401 })
  }

  let admin: ReturnType<typeof createAdminClient>
  try {
    admin = createAdminClient()
  } catch {
    return NextResponse.json({ error: 'Ingestion API indisponible.' }, { status: 500 })
  }

  const keyHash = await sha256Hex(match[1])
  const { data: apiKey, error: keyError } = await admin
    .from('org_api_keys')
    .select('id, organization_id, is_active')
    .eq('key_hash', keyHash)
    .maybeSingle()

  if (keyError || !apiKey || !apiKey.is_active) {
    return NextResponse.json({ error: 'Clé API invalide ou révoquée.' }, { status: 401 })
  }

  const { error: touchError } = await admin
    .from('org_api_keys')
    .update({ last_used_at: new Date().toISOString() })
    .eq('id', apiKey.id)

  if (touchError) {
    return NextResponse.json({ error: 'Impossible de journaliser la clé API.' }, { status: 500 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'JSON illisible.' }, { status: 400 })
  }

  const parsed = ingestPayloadSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'Payload invalide.',
        details: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
      { status: 400 },
    )
  }

  try {
    const report = await submitIngest(admin, {
      organizationId: apiKey.organization_id,
      grain: parsed.data.grain,
      rows: parsed.data.rows as Json,
      deduplicateStateTimes: parsed.data.deduplicate_state_times ?? true,
      sourceType: 'api',
      fileName: null,
    })

    return NextResponse.json(report)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Import refusé.'
    return NextResponse.json({ error: message }, { status: 400 })
  }
}
