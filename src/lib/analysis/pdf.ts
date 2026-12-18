import pdfMake from 'pdfmake/build/pdfmake'
import fonts from 'pdfmake/build/vfs_fonts'
import type { Content, TDocumentDefinitions } from 'pdfmake/interfaces'
import {
  plotLabel,
  reportContent,
  type reportSummary,
} from '@src/lib/analysis/summary'
import type ModelingAppFile from '@src/lib/modelingAppFile'

pdfMake.addVirtualFileSystem(fonts)
pdfMake.setUrlAccessPolicy(() => false)

type PdfReport = {
  id: string
  run?: string
  summary: ReturnType<typeof reportSummary>
  plots: { caption: string; blob: Blob }[]
  details?: string
}

function pngUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

// Only text from the sanitized report enters the document. Plots are supplied
// separately from the same local PNGs that the Analysis pane displays.
function detailBlocks(markdown: string): Content[] {
  const root = reportContent(markdown)
  root.querySelector('h1')?.remove()
  for (const br of root.querySelectorAll('br')) br.replaceWith('\n')
  return Array.from(root.children, (node): Content => {
    if (node.matches('ul, ol')) {
      const items = Array.from(
        node.children,
        (item): Content => ({
          text: item.textContent.trim(),
          margin: [0, 0, 0, 4],
        })
      )
      return node.matches('ol') ? { ol: items } : { ul: items }
    }
    if (node instanceof HTMLTableElement && node.rows.length) {
      const body = Array.from(node.rows, (row) =>
        Array.from(row.cells, (cell) => ({
          text: cell.textContent.trim(),
          bold: cell.tagName === 'TH',
        }))
      )
      return {
        table: { headerRows: 1, widths: body[0].map(() => '*'), body },
        layout: 'lightHorizontalLines',
        fontSize: 9.5,
        margin: [0, 2, 0, 6],
      }
    }
    const text = node.textContent.trim()
    return node.matches('h2, h3, h4')
      ? { text, fontSize: 12, bold: true, margin: [0, 5, 0, 3] }
      : { text, margin: [0, 0, 0, 5] }
  })
}

export async function analysisPdf({
  id,
  run,
  summary,
  plots,
  details,
}: PdfReport): Promise<ModelingAppFile> {
  const { title, subtitle, metrics, takeaway, limit } = summary
  const heading = title || 'Analysis report'
  const wide = plots.length >= 2
  const appendix = Boolean(
    details && (plots.length || metrics.length || takeaway)
  )
  const content: Content[] = [
    { text: heading, fontSize: 24, bold: true },
    { text: subtitle, fontSize: 13, color: '#475569', margin: [0, 2, 0, 12] },
  ]
  if (metrics.length) {
    content.push({
      table: {
        widths: metrics.map(() => '*'),
        body: [
          metrics.map(({ label, value }) => ({
            fillColor: '#eef3fc',
            margin: [9, 6, 9, 6],
            stack: [
              { text: label, color: '#374967' },
              { text: value, fontSize: 19, bold: true, margin: [0, 3, 0, 0] },
            ],
          })),
        ],
      },
      layout: 'noBorders',
      margin: [0, 0, 0, 10],
    })
  }
  if (takeaway)
    content.push({ text: takeaway, fontSize: 12, margin: [0, 0, 0, 8] })
  if (limit) {
    content.push({
      table: {
        widths: ['*'],
        body: [
          [
            {
              text: limit,
              margin: [9, 5, 9, 5],
              color: '#333333',
              fillColor: '#eeeeee',
            },
          ],
        ],
      },
      layout: 'noBorders',
    })
  }
  for (let i = 0; i < plots.length; i += 2) {
    const columns = await Promise.all(
      plots.slice(i, i + 2).map(
        async ({ caption, blob }): Promise<Content> => ({
          stack: [
            {
              text: plotLabel(caption),
              bold: true,
              fontSize: 12,
              margin: [0, 0, 0, 4],
            },
            { image: await pngUrl(blob), fit: wide ? [365, 270] : [510, 420] },
          ],
          alignment: 'center',
        })
      )
    )
    content.push({
      columns,
      columnGap: 18,
      unbreakable: true,
      margin: [0, 16, 0, 0],
    })
  }
  if (details) {
    if (appendix) {
      content.push({
        text: heading,
        fontSize: 18,
        bold: true,
        margin: [0, 0, 0, 8],
        pageBreak: 'before',
        pageOrientation: 'portrait',
      })
    }
    content.push({
      stack: detailBlocks(details),
      fontSize: 10,
      lineHeight: 1.1,
    })
  }
  const doc: TDocumentDefinitions = {
    info: {
      title: [heading, subtitle].filter(Boolean).join(' - '),
      creator: 'Zoo Design Studio',
    },
    pageSize: 'A4',
    pageOrientation: wide ? 'landscape' : 'portrait',
    pageMargins: [38, 48, 38, 40],
    defaultStyle: { fontSize: 10.5, color: '#172135' },
    header: {
      columns: [
        { text: 'Zoo Design Studio', bold: true },
        { text: 'Analysis', alignment: 'right' },
      ],
      color: '#2855ad',
      margin: [38, 22, 38, 0],
    },
    footer: (page, count) => ({
      columns: [
        { text: 'Run ' + id },
        { text: page + ' / ' + count, alignment: 'right' },
      ],
      margin: [38, 10, 38, 0],
      color: '#576578',
      fontSize: 9,
    }),
    content,
  }
  const contents = await pdfMake.createPdf(doc).getBuffer()
  const name = heading
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .trim()
    .slice(0, 80)
  return {
    name:
      (name || 'Analysis') +
      ' - ' +
      id.slice(0, 8) +
      (run ? ' - ' + run.slice(-8) : '') +
      (appendix ? ' - full.pdf' : '.pdf'),
    contents: Uint8Array.from(contents),
  }
}
