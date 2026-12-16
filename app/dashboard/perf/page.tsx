import type { Metadata } from 'next'
import { Suspense } from 'react'
import { PerfBoard } from '@/components/perf/perf-board'

export const metadata: Metadata = {
  title: 'Pilotage & Perf · EZ Suite',
}

export default function PerfPage() {
  return (
    <Suspense fallback={<p className="bg-[#F7F6F1] p-8 text-sm text-slate-500">Chargement du pilotage…</p>}>
      <PerfBoard />
    </Suspense>
  )
}
