import { expect, it } from 'vitest'
import {
  contrast,
  inspectControls,
} from '@src/lib/personalPlugins/previewChecks'
it('reports the same contrast in either theme', () => {
  expect(contrast(1, 0)).toBe(21)
  expect(contrast(0.1, 0.2)).toEqual(contrast(0.2, 0.1))
  expect(contrast(0.1, 0.2)).toBeLessThan(4.5)
})
it('finds clipped toolbars without treating a scrolling sheet as a broken layout', () => {
  const root = document.createElement('div').attachShadow({ mode: 'open' })
  for (const tag of ['div', 'header']) {
    const el = document.createElement(tag)
    Object.defineProperties(el, {
      clientWidth: { value: 100 },
      scrollWidth: { value: 150 },
    })
    root.append(el)
    expect(inspectControls(root)).toEqual(
      tag === 'header' ? ['layout/overflow'] : []
    )
  }
})
