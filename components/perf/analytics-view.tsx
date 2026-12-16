'use client'

import { useMemo, useRef, useState } from 'react'
import { bucketKeys, fteForPeriod, measureKpi, previousPeriod, type Grain } from '@/lib/perf/engine'
import { formatKpiValue } from '@/lib/perf/present'
import type { PerfCatalog, PerfKpi, PerfScope } from '@/components/perf/types'

const RIGHT_CODES = [
  ['voice_answer_rate', 'Answer Rate'],
  ['voice_abandon_rate', 'Abandon Rate'],
  ['voice_aht', 'AHT'],
  ['voice_asa', 'ASA'],
  ['voice_sla', 'SLA / QS'],
  ['csat', 'CSAT'],
  ['fte', 'FTE / ETP'],
] as const

export function AnalyticsView({ catalog, scope, kpis }: { catalog: PerfCatalog; scope: PerfScope; kpis: PerfKpi[] }) {
  const svgRef = useRef<SVGSVGElement>(null)
  const [leftCodes, setLeftCodes] = useState<string[]>(kpis.filter((kpi) => kpi.active && kpi.unit === 'number').slice(0, 2).map((kpi) => kpi.code))
  const [chart, setChart] = useState<'area' | 'bar' | 'line'>('line')
  const [showTarget, setShowTarget] = useState(true)
  const [rightCode, setRightCode] = useState<(typeof RIGHT_CODES)[number][0]>('voice_sla')
  const [grain, setGrain] = useState<Grain>('day')
  const [marks, setMarks] = useState(true)
  const [compare, setCompare] = useState(false)
  const [hover, setHover] = useState<number | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const buckets = bucketKeys(scope.start, scope.end, grain)
  const leftKpis = kpis.filter((kpi) => leftCodes.includes(kpi.code))
  const rightKpi = kpis.find((kpi) => kpi.code === rightCode) ?? null
  const series = useMemo(() => {
    return {
      left: leftKpis.map((kpi) => ({
        kpi,
        points: buckets.map((bucket) => measureKpi(catalog.source, { ...scope, start: bucket.start, end: bucket.end }, kpi.formula)),
      })),
      right: buckets.map((bucket) =>
        rightCode === 'fte'
          ? fteForPeriod(catalog.capacity, bucket.start, bucket.end)
          : rightKpi
            ? measureKpi(catalog.source, { ...scope, start: bucket.start, end: bucket.end }, rightKpi.formula)
            : null,
      ),
      previous: compare
        ? bucketKeys(previousPeriod(scope.start, scope.end).start, previousPeriod(scope.start, scope.end).end, grain).map((bucket) =>
            rightCode === 'fte'
              ? fteForPeriod(catalog.capacity, bucket.start, bucket.end)
              : rightKpi
                ? measureKpi(catalog.source, { ...scope, start: bucket.start, end: bucket.end }, rightKpi.formula)
                : null,
          )
        : [],
    }
  }, [buckets, catalog, compare, leftKpis, rightCode, rightKpi, scope])

  const width = 760
  const height = 280
  const pad = { left: 42, right: 42, top: 16, bottom: 28 }
  const innerW = width - pad.left - pad.right
  const innerH = height - pad.top - pad.bottom
  const leftMax = Math.max(1, ...series.left.flatMap((item) => item.points.map((point) => point ?? 0)))
  const rightMax = Math.max(1, ...series.right.map((point) => point ?? 0), ...(rightKpi?.target ? [rightKpi.target] : []))
  const x = (index: number) => pad.left + (buckets.length <= 1 ? innerW / 2 : (index / (buckets.length - 1)) * innerW)
  const yLeft = (value: number) => pad.top + innerH - (value / leftMax) * innerH
  const yRight = (value: number) => pad.top + innerH - (value / rightMax) * innerH
  const rightPath = linePath(series.right, x, yRight)
  const target = showTarget ? leftKpis.find((kpi) => kpi.target != null)?.target ?? rightKpi?.target ?? null : null

  async function copyImage() {
    const svg = svgRef.current
    if (!svg) return
    const xml = new XMLSerializer().serializeToString(svg)
    const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const image = new Image()
    image.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = width * 2
      canvas.height = height * 2
      const context = canvas.getContext('2d')
      if (!context) return
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      canvas.toBlob(async (png) => {
        try {
          if (png && navigator.clipboard && 'write' in navigator.clipboard) {
            await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
            setNotice('Graphique copié en PNG.')
          } else setNotice('Le presse-papiers image n’est pas disponible dans ce navigateur.')
        } catch {
          setNotice('La copie PNG a été refusée par le navigateur.')
        }
        URL.revokeObjectURL(url)
      }, 'image/png')
    }
    image.src = url
  }

  return (
    <div className="mt-6 grid gap-4">
      <section className="rounded-2xl border border-[#E2E0D8] bg-white p-4">
        <p className="text-xs font-semibold tracking-wider text-slate-400">AXE GAUCHE</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {kpis.filter((kpi) => kpi.active).map((kpi) => {
            const on = leftCodes.includes(kpi.code)
            return (
              <button
                key={kpi.id}
                type="button"
                onClick={() => setLeftCodes((current) => on ? current.filter((code) => code !== kpi.code) : [...current, kpi.code])}
                className={`rounded-full px-3 py-1 text-xs font-semibold ${on ? 'bg-[#F4C430] text-[#0F2D46]' : 'border border-[#E2E0D8] text-[#0F2D46]'}`}
              >
                {kpi.name}
              </button>
            )
          })}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="inline-grid grid-flow-col rounded-full border border-[#E2E0D8] bg-white p-1">
            {(['area', 'bar', 'line'] as const).map((value) => (
              <button key={value} type="button" onClick={() => setChart(value)} className={`rounded-full px-3 py-1 text-sm ${chart === value ? 'bg-[#F4C430] font-semibold text-[#0F2D46]' : 'text-[#0F2D46]'}`}>
                {value === 'area' ? 'Aire' : value === 'bar' ? 'Barres' : 'Courbe'}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setShowTarget((value) => !value)} className={`rounded-full px-3 py-1 text-sm font-semibold ${showTarget ? 'bg-[#0F2D46] text-white' : 'border border-[#E2E0D8] text-[#0F2D46]'}`}>
            Objectif
          </button>
        </div>
      </section>
      <section className="rounded-2xl border border-[#E2E0D8] bg-white p-4">
        <p className="text-xs font-semibold tracking-wider text-slate-400">AXE DROIT</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {RIGHT_CODES.map(([code, label]) => (
            <button key={code} type="button" onClick={() => setRightCode(code)} className={`rounded-full px-3 py-1 text-xs font-semibold ${rightCode === code ? 'bg-[#0F2D46] text-white' : 'border border-[#E2E0D8] text-[#0F2D46]'}`}>
              {label}
            </button>
          ))}
        </div>
      </section>
      <section className="rounded-2xl border border-[#E2E0D8] bg-white p-4">
        <p className="text-xs font-semibold tracking-wider text-slate-400">GRANULARITÉ</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <div className="inline-grid grid-flow-col rounded-full border border-[#E2E0D8] p-1">
            {(['day', 'week', 'month'] as const).map((value) => (
              <button key={value} type="button" onClick={() => setGrain(value)} className={`rounded-full px-3 py-1 text-sm ${grain === value ? 'bg-[#F4C430] font-semibold text-[#0F2D46]' : 'text-[#0F2D46]'}`}>
                {value === 'day' ? 'Jour' : value === 'week' ? 'Semaine' : 'Mois'}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setMarks((value) => !value)} className={`rounded-full px-3 py-1 text-sm ${marks ? 'bg-[#F4C430] font-semibold text-[#0F2D46]' : 'border border-[#E2E0D8]'}`}>Faits marquants</button>
          <button type="button" onClick={() => setCompare((value) => !value)} className={`rounded-full px-3 py-1 text-sm ${compare ? 'bg-[#F4C430] font-semibold text-[#0F2D46]' : 'border border-[#E2E0D8]'}`}>Période précédente</button>
          <button type="button" onClick={() => void copyImage()} className="rounded-xl bg-[#F4C430] px-4 py-2 text-sm font-semibold text-[#0F2D46] hover:brightness-95">Copier en image (PNG)</button>
        </div>
        {notice ? <p className="mt-2 text-xs text-slate-500">{notice}</p> : null}
        <svg ref={svgRef} viewBox={`0 0 ${width} ${height}`} className="mt-3 h-auto w-full" role="img" aria-label="Graphique croisé">
          <rect width={width} height={height} fill="#ffffff" />
          {target != null ? (
            <line x1={pad.left} x2={width - pad.right} y1={yLeft(target)} y2={yLeft(target)} stroke="#F4C430" strokeDasharray="4 4" />
          ) : null}
          {series.left.map((item, seriesIndex) =>
            chart === 'bar'
              ? item.points.map((point, index) => (
                  <rect key={`${item.kpi.id}-${index}`} x={x(index) - 6 + seriesIndex * 4} y={yLeft(point ?? 0)} width="8" height={pad.top + innerH - yLeft(point ?? 0)} fill="#0F2D46" opacity={0.75} />
                ))
              : (
                  <path
                    key={item.kpi.id}
                    d={chart === 'area' ? areaPath(item.points, x, yLeft, pad.top + innerH) : linePath(item.points, x, yLeft)}
                    fill={chart === 'area' ? 'rgba(15,45,70,0.12)' : 'none'}
                    stroke="#0F2D46"
                    strokeWidth="2"
                  />
                ),
          )}
          {compare ? <path d={linePath(series.previous, x, yRight)} fill="none" stroke="#F4C430" strokeOpacity="0.45" strokeDasharray="5 4" /> : null}
          <path d={rightPath} fill="none" stroke="#F4C430" strokeWidth="2.5" />
          {marks
            ? extremeIndexes(series.right).map((index) => (
                <circle key={index} cx={x(index)} cy={yRight(series.right[index] ?? 0)} r="4" fill="#0F2D46" />
              ))
            : null}
          {buckets.map((bucket, index) => (
            <rect key={bucket.key} x={x(index) - innerW / Math.max(buckets.length, 1) / 2} y={pad.top} width={innerW / Math.max(buckets.length, 1)} height={innerH} fill="transparent" onMouseEnter={() => setHover(index)} onMouseLeave={() => setHover(null)} />
          ))}
          {hover != null ? (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={pad.top + innerH} stroke="#E2E0D8" />
              <rect x={Math.min(x(hover) + 8, width - 180)} y={pad.top} width="160" height={48 + series.left.length * 16} rx="8" fill="#0F2D46" />
              <text x={Math.min(x(hover) + 16, width - 172)} y={pad.top + 16} fill="#F7F6F1" fontSize="11">{buckets[hover].key}</text>
              <text x={Math.min(x(hover) + 16, width - 172)} y={pad.top + 32} fill="#F4C430" fontSize="11">
                {RIGHT_CODES.find((item) => item[0] === rightCode)?.[1]} {formatKpiValue(series.right[hover], rightKpi?.unit ?? 'number')}
              </text>
              {series.left.map((item, index) => (
                <text key={item.kpi.id} x={Math.min(x(hover) + 16, width - 172)} y={pad.top + 48 + index * 14} fill="#F7F6F1" fontSize="11">
                  {item.kpi.name} {formatKpiValue(item.points[hover], item.kpi.unit)}
                </text>
              ))}
            </g>
          ) : null}
        </svg>
      </section>
    </div>
  )
}

function linePath(points: (number | null)[], x: (index: number) => number, y: (value: number) => number) {
  return points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${x(index)} ${y(point ?? 0)}`).join(' ')
}

function areaPath(points: (number | null)[], x: (index: number) => number, y: (value: number) => number, baseline: number) {
  if (points.length === 0) return ''
  return `${linePath(points, x, y)} L ${x(points.length - 1)} ${baseline} L ${x(0)} ${baseline} Z`
}

function extremeIndexes(points: (number | null)[]) {
  let max = -Infinity
  let min = Infinity
  let maxIndex = 0
  let minIndex = 0
  points.forEach((point, index) => {
    if (point == null) return
    if (point > max) {
      max = point
      maxIndex = index
    }
    if (point < min) {
      min = point
      minIndex = index
    }
  })
  return maxIndex === minIndex ? [maxIndex] : [maxIndex, minIndex]
}
