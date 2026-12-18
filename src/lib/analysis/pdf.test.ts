import { PNG } from 'pngjs'
import { expect, it } from 'vitest'
import { analysisPdf } from '@src/lib/analysis/pdf'
import { reportSummary } from '@src/lib/analysis/summary'

const id = 'c9b30733-90e7-4d0c-95e6-0173132183e6'

it('generates a local PDF with both plots, and adds details only when requested', async () => {
  const details = [
    '# Yellow clevis link: 4.905 kN static pull',
    '## Results',
    '| Quantity | Result | Location |',
    '| --- | --- | --- |',
    '| Peak von Mises stress | 106.7 MPa | Bore |',
    '| Maximum total displacement | 0.00701 mm | Rim |',
    '',
    '## Limits',
    'Capacity is undetermined. Do not use this result to approve a lift or suspend a live animal.',
    '## Details',
    '- Restrained pivot',
    '- Axial load',
    '',
    'Mesh size 0.65 mm. Reaction −4,905 N.',
  ].join('\n')
  function plot(red: number) {
    const pixel = new PNG({ width: 1, height: 1 })
    pixel.data.set([red, 0, 0, 255])
    const png = PNG.sync.write(pixel, { colorType: 2 })
    return new Blob([Uint8Array.from(png)], { type: 'image/png' })
  }
  const input = {
    id,
    summary: reportSummary(details),
    plots: [
      { caption: 'Total displacement (mm)', blob: plot(0) },
      { caption: 'Von Mises stress (MPa)', blob: plot(255) },
    ],
  }
  const compact = await analysisPdf(input)
  expect(compact.name).toBe('Yellow clevis link - c9b30733.pdf')
  const pdf = new TextDecoder().decode(compact.contents)
  expect(pdf).toMatch(/^%PDF-/)
  expect(pdf.match(/\/Subtype \/Image\b/g)).toHaveLength(2)
  expect(pdf).toContain('/Count 1')
  const full = await analysisPdf({ ...input, details })
  expect(full.name).toBe('Yellow clevis link - c9b30733 - full.pdf')
  expect(new TextDecoder().decode(full.contents)).toContain('/Count 2')
})

it('preserves the text of unstructured reports and creates a safe filename', async () => {
  const details = '# ../../*?\\\n\nUnable to complete mesh generation.'
  const file = await analysisPdf({
    id,
    summary: reportSummary(details),
    details,
    plots: [],
  })
  expect(file.name).toBe('Analysis - c9b30733.pdf')
  expect(new TextDecoder().decode(file.contents)).toContain('/Count 1')
})

it('distinguishes two requests that reuse the same solver job', async () => {
  const input = { id, summary: reportSummary('# Link'), plots: [] }
  const first = await analysisPdf({
    ...input,
    run: 'run-1797562000000-12121212-cdcd-4646-aaba-123456789abc',
  })
  const second = await analysisPdf({
    ...input,
    run: 'run-1797562000000-23232323-abab-4567-aaba-abcdef123456',
  })
  expect(first.name).not.toBe(second.name)
  expect(first.name).toContain('c9b30733')
})
