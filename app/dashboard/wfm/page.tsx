import type { Metadata } from 'next'
import { Suspense } from 'react'
import { ForecastBoard } from '@/components/wfm/forecast-board'

export const metadata: Metadata = {
  title: 'Prévision & WFM · EZ Suite',
}

export default function WfmPage() {
  return (
    <Suspense fallback={<p className="bg-[#F7F6F1] p-8 text-sm text-slate-500">Chargement de la prévision…</p>}>
      <ForecastBoard />
    </Suspense>
  )
}
