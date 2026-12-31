import type { Rule } from '@src/lib/personalPlugins/quality'

/** Measure only Studio-rendered controls. No text, pixels or guest data leave the preview. */
export function inspectControls(root: ShadowRoot): Rule[] {
  const results = new Set<Rule>()
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const context = canvas.getContext('2d', { willReadFrequently: true })
  const cache = new Map<string, number | undefined>()
  function luminance(color: string) {
    if (!context) return
    if (cache.has(color)) return cache.get(color)
    context.clearRect(0, 0, 1, 1)
    context.fillStyle = color
    context.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data
    if (a !== 255) return
    const linear = (n: number) =>
      n <= 10 ? n / 3294.6 : ((n / 255 + 0.055) / 1.055) ** 2.4
    const value = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
    cache.set(color, value)
    return value
  }
  for (const el of root.querySelectorAll<HTMLElement>(
    'header,footer,.lsr-board-head,main'
  )) {
    if (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
      results.add('layout/overflow')
  }
  for (const el of root.querySelectorAll<HTMLButtonElement | HTMLInputElement>(
    'button,input'
  )) {
    if (!el.getClientRects().length) continue
    if (
      !el.textContent?.trim() &&
      !el.getAttribute('aria-label')?.trim() &&
      !el.title &&
      !el.labels?.[0]?.textContent?.trim()
    )
      results.add('accessibility/label')
    if (el.disabled) continue
    const style = getComputedStyle(el)
    const ink = luminance(style.color),
      surface = luminance(style.backgroundColor)
    if (
      ink !== undefined &&
      surface !== undefined &&
      contrast(ink, surface) < 4.5
    )
      results.add('theme/contrast')
  }
  return [...results]
}

export function contrast(a: number, b: number) {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

export function observeControls(
  root: ShadowRoot,
  publish: (rules: Rule[]) => void
) {
  let frame = 0
  const check = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => publish(inspectControls(root)))
  }
  const mutations = new MutationObserver(check)
  mutations.observe(document.body, {
    attributes: true,
    attributeFilter: ['class'],
  })
  mutations.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class', 'data-shininess'],
  })
  mutations.observe(root, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  })
  const resize = new ResizeObserver(check)
  resize.observe(root.host)
  check()
  return () => {
    cancelAnimationFrame(frame)
    mutations.disconnect()
    resize.disconnect()
  }
}
