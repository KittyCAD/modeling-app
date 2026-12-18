import { renderSafeMarkdown } from '@src/lib/markdown'

export function reportContent(text: string) {
  const template = document.createElement('template')
  template.innerHTML = renderSafeMarkdown(text, { allowImages: false })
  return template.content
}

// Read the same headings and cells as the full report. Never infer a safety
// decision from the solver status, convert units, or evaluate Markdown links.
export function reportSummary(text: string) {
  const content = reportContent(text)
  const heading = content.querySelector('h1')?.textContent?.trim() ?? ''
  const [title, ...load] = heading.split(': ')
  const sections = Array.from(content.querySelectorAll('h2, h3'))
  function section(pattern: RegExp) {
    const heading = sections.find((h) =>
      pattern.test(h.textContent?.trim() ?? '')
    )
    const elements: Element[] = []
    let node = heading?.nextElementSibling
    while (node && !node.matches('h1, h2, h3')) {
      elements.push(node)
      node = node.nextElementSibling
    }
    return elements
  }
  const table = section(/^(key )?results$/i).find((el) => el.matches('table'))
  const headers = Array.from(table?.querySelectorAll('th') ?? [], (cell) =>
    cell.textContent?.trim()
  )
  let peakStress: string | undefined
  const metrics: { label: string; value: string }[] = []
  if (
    /^(quantity|metric|measure)$/i.test(headers[0] ?? '') &&
    /^(result|value)$/i.test(headers[1] ?? '')
  ) {
    for (const row of table?.querySelectorAll('tbody tr') ?? []) {
      const label = row.children[0]?.textContent?.trim()
      const value = row.children[1]?.textContent?.trim()
      if (!label || !value) continue
      if (metrics.length < 2) metrics.push({ label, value })
      // Only an overall peak belongs in the run list. A local bore peak is a different quantity.
      if (
        /^(?:peak|max(?:imum)?\.?) von mises stress$/i.test(label) &&
        /^\d+(?:[.,]\d+)?(?:e[+-]?\d+)?\s*(?:G|M|k)?Pa$/.test(value)
      )
        peakStress ??= value
    }
  }

  const takeaway = section(/^(takeaway|conclusion)$/i)
    .find((el) => el.matches('p'))
    ?.textContent?.trim()
  const limit = section(/^(limits|caution)$/i)
    .flatMap<Element>((el) =>
      el.matches('p') ? [el] : Array.from(el.querySelectorAll('li'))
    )
    .map((el) => el.textContent?.trim())
    .join(' ')
  // Older reports mix explicit cautions with a long discussion. Keep those
  // sentences verbatim, without bringing solver diagnostics into the summary.
  const cautions = Array.from(content.querySelectorAll('p, li'))
    .flatMap((p) => (p.textContent ?? '').trim().split(/(?<=[.!?])\s+/))
    .filter((line) =>
      /^(?:do not\b|unsafe\b|capacity is (?:unknown|undetermined)|not (?:rated|approved|safe)\b|(?:the )?(?:solve|solver|analysis|simulation|job) (?:failed|did not converge))/i.test(
        line
      )
    )
  return {
    title,
    subtitle: load.join(': '),
    metrics,
    peakStress,
    takeaway,
    limit: [
      limit,
      ...new Set(
        cautions.filter(
          (line) => !limit.includes(line) && !takeaway?.includes(line)
        )
      ),
    ]
      .filter(Boolean)
      .join(' '),
  }
}

export function plotLabel(caption: string) {
  // Retain the complete caption, including load case and scale, in the zoom view.
  return caption.match(/^([^,]+\([^)]*\)),\s/)?.[1] ?? caption
}
