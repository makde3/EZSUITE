export function PlanChart({ rows }: { rows: { label: string; volume: number; requiredFte: number; plannedFte: number }[] }) {
  const width = 760
  const height = 280
  const pad = { left: 48, right: 48, top: 28, bottom: 36 }
  const innerW = width - pad.left - pad.right
  const innerH = height - pad.top - pad.bottom
  if (rows.length === 0) {
    return <p className="rounded-2xl border border-[#E2E0D8] bg-white p-5 text-sm text-slate-500">Aucun point à tracer.</p>
  }
  const maxVolume = Math.max(1, ...rows.map((row) => row.volume))
  const maxFte = Math.max(1, ...rows.map((row) => Math.max(row.requiredFte, row.plannedFte)))
  const x = (index: number) => pad.left + (rows.length <= 1 ? innerW / 2 : (index / (rows.length - 1)) * innerW)
  const yVolume = (value: number) => pad.top + innerH - (value / maxVolume) * innerH
  const yFte = (value: number) => pad.top + innerH - (value / maxFte) * innerH
  const volumeArea = [
    `M ${x(0)} ${pad.top + innerH}`,
    ...rows.map((row, index) => `L ${x(index)} ${yVolume(row.volume)}`),
    `L ${x(rows.length - 1)} ${pad.top + innerH}`,
    'Z',
  ].join(' ')
  const volumeLine = rows.map((row, index) => `${index === 0 ? 'M' : 'L'} ${x(index)} ${yVolume(row.volume)}`).join(' ')
  const required = rows.map((row, index) => `${index === 0 ? 'M' : 'L'} ${x(index)} ${yFte(row.requiredFte)}`).join(' ')
  const step = Math.max(1, Math.ceil(rows.length / 6))

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label="Volume prévu, besoin ETP et capacité">
      <rect width={width} height={height} fill="#ffffff" />
      <path d={volumeArea} fill="#0F2D46" fillOpacity="0.18" />
      <path d={volumeLine} fill="none" stroke="#0F2D46" strokeWidth="2" />
      <text x={pad.left} y={14} fontSize="11" fill="#0F2D46">Volume prévu</text>
      <text x={width - pad.right} y={14} fontSize="11" fill="#2E8F86" textAnchor="end">ETP requis</text>
      <path d={required} fill="none" stroke="#2E8F86" strokeWidth="3" />
      {rows.length <= 35
        ? rows.map((row, index) => (
          <circle key={`${row.label}-need`} cx={x(index)} cy={yFte(row.requiredFte)} r="3.2" fill="#2E8F86" stroke="#ffffff" strokeWidth="1">
            <title>{`${row.label} · volume ${Math.round(row.volume)} · ETP ${row.requiredFte.toFixed(1)}`}</title>
          </circle>
        ))
        : null}
      {rows.map((row, index) =>
        index % step === 0 ? (
          <text key={`${row.label}-axis`} x={x(index)} y={height - 12} textAnchor="middle" fontSize="10" fill="#64748b">
            {row.label}
          </text>
        ) : null,
      )}
    </svg>
  )
}
