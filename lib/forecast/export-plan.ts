export type ExportRow = {
  period: string
  volume: number
  requiredFte: number
  plannedFte: number
  gap: number
  coverage: number | null
  holiday: string
}

export async function exportPlanWorkbook(rows: ExportRow[], title: string) {
  const imported = await import('xlsx-js-style')
  const XLSX = imported.utils ? imported : imported.default
  const header = ['Période', 'Volume prévu', 'ETP requis', 'Capacité nette', 'Écart ETP', 'Couverture (%)', 'Férié']
  const body = rows.map((row) => [
    row.period,
    row.volume,
    row.requiredFte,
    row.plannedFte,
    row.gap,
    row.coverage == null ? '' : row.coverage,
    row.holiday,
  ])
  const sheet = XLSX.utils.aoa_to_sheet([[title], [], header, ...body])
  const width = header.length
  for (let column = 0; column < width; column += 1) {
    const cell = sheet[XLSX.utils.encode_cell({ r: 2, c: column })]
    if (!cell) continue
    cell.s = {
      font: { bold: true, color: { rgb: 'F4C430' }, name: 'Calibri' },
      fill: { fgColor: { rgb: '0F2D46' } },
      alignment: { horizontal: 'center' },
    }
  }
  const titleCell = sheet.A1
  if (titleCell) titleCell.s = { font: { bold: true, sz: 16, color: { rgb: '0F2D46' }, name: 'Calibri' } }
  sheet['!cols'] = header.map((label) => ({ wch: Math.max(14, label.length + 2) }))
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, 'E-Z Forecast')
  XLSX.writeFile(book, 'ez-forecast.xlsx')
}

export async function exportPlanPptx(input: { title: string; volume: string; required: string; coverage: string; verdict: string; rows: ExportRow[] }) {
  const PptxGenJS = (await import('pptxgenjs')).default
  const pptx = new PptxGenJS()
  pptx.layout = 'LAYOUT_WIDE'
  pptx.author = 'MakConsult'
  pptx.title = 'E-Z Forecast'
  const slide = pptx.addSlide()
  slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: '100%', h: 0.18, fill: { color: 'F4C430' } })
  slide.addText('E-Z Forecast', { x: 0.45, y: 0.35, w: 8, h: 0.4, fontFace: 'Calibri', fontSize: 24, bold: true, color: '0F2D46' })
  slide.addText(input.title, { x: 0.45, y: 0.8, w: 10, h: 0.3, fontFace: 'Calibri', fontSize: 14, color: '1F3A56' })
  const kpis = [
    ['Volume total', input.volume],
    ['ETP moyen requis', input.required],
    ['Couverture', input.coverage],
  ]
  kpis.forEach((kpi, index) => {
    slide.addText(
      [
        { text: `${kpi[0]}\n`, options: { fontSize: 11, color: '64748B' } },
        { text: kpi[1], options: { fontSize: 20, bold: true, color: '0F2D46' } },
      ],
      { x: 0.45 + index * 3.1, y: 1.3, w: 2.8, h: 0.9, fontFace: 'Calibri' },
    )
  })
  slide.addText(input.verdict, { x: 0.45, y: 2.3, w: 12, h: 0.7, fontFace: 'Calibri', fontSize: 14, color: '0F2D46' })
  const table = [
    ['Période', 'Volume', 'Besoin', 'Capacité', 'Couverture'].map((label) => ({
      text: label,
      options: { fill: { color: '0F2D46' }, color: 'F4C430', bold: true, align: 'center' as const },
    })),
    ...input.rows.slice(0, 8).map((row) =>
      [row.period, String(row.volume), row.requiredFte.toFixed(2), row.plannedFte.toFixed(2), row.coverage == null ? '—' : `${row.coverage.toFixed(1)} %`].map((text) => ({ text })),
    ),
  ]
  slide.addTable(table, { x: 0.45, y: 3.15, w: 12.2, h: 3.2, fontFace: 'Calibri', fontSize: 11, color: '0F2D46', border: { pt: 0.5, color: 'E2E0D8' } })
  if (typeof document === 'undefined') {
    await pptx.writeFile({ fileName: 'ez-forecast.pptx' })
    return
  }
  const data = await pptx.write({ outputType: 'blob' })
  const blob = data instanceof Blob ? data : new Blob([data as BlobPart])
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'ez-forecast.pptx'
  link.click()
  URL.revokeObjectURL(url)
}
