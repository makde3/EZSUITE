import { NextResponse } from 'next/server'
import { loadPeoplePlan } from '@/lib/wfm/load'
import { createServerSupabase } from '@/lib/supabase/server'
import { shiftIsoDate, todayIso } from '@/lib/people/dates'

export async function GET(request: Request) {
  const supabase = await createServerSupabase()
  if (!supabase) return NextResponse.json({ error: 'Supabase n’est pas configuré.' }, { status: 503 })
  const { data, error } = await supabase.auth.getUser()
  if (error || !data.user) return NextResponse.json({ error: 'Session absente.' }, { status: 401 })

  const { data: members, error: memberError } = await supabase
    .from('org_members')
    .select('organization_id')
    .eq('user_id', data.user.id)
    .limit(1)
  if (memberError) return NextResponse.json({ error: memberError.message }, { status: 400 })
  const organizationId = members?.[0]?.organization_id
  if (!organizationId) return NextResponse.json({ error: 'Aucune organisation.' }, { status: 403 })

  const url = new URL(request.url)
  const start = url.searchParams.get('start')
  const end = url.searchParams.get('end')
  const dates: string[] = []
  if (start && end && start <= end) {
    let cursor = start
    while (cursor <= end && dates.length < 400) {
      dates.push(cursor)
      cursor = shiftIsoDate(cursor, 1)
    }
  } else {
    for (let index = 0; index < 28; index += 1) dates.push(shiftIsoDate(todayIso(), -27 + index))
  }

  try {
    const plan = await loadPeoplePlan(supabase, organizationId, dates)
    return NextResponse.json({
      rows: plan.series,
      recap: plan.recap,
      holidays: plan.holidays,
      summary: plan.summary,
    })
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : 'Capacité illisible.'
    return NextResponse.json({ error: message }, { status: 400 })
  }
}
