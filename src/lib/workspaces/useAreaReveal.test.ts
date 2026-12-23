import { expect, it, vi } from 'vitest'
import { createArrangement, leaves } from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'
import { revealEditorArea } from '@src/lib/workspaces/useAreaReveal'

it.each([
  [150, 'horizontal'],
  [600, 'vertical'],
] as const)(
  'places Files beside or below the tree at %i px high',
  (height, direction) => {
    const canvas = document.createElement('div')
    canvas.dataset.layoutSurface = ''
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 960, height)
    )
    document.body.append(canvas)
    try {
      const arrangement = createArrangement(
        {
          id: 'custom',
          areas: {
            files: { preferBelow: 'kcl.feature-tree' },
            'kcl.feature-tree': {},
          },
          label: 'Home',
          defaultScope: 'project',
          defaultVersion: 1,
          layout: area('tree', 'file', 'kcl.feature-tree'),
        },
        undefined,
        { getItem: () => null, setItem: () => {} }
      )
      const files = { id: 'files', scope: 'project', label: 'Files' } as const
      const id = revealEditorArea(arrangement, files)
      expect(arrangement.get()).toMatchObject({ kind: 'split', direction })
      expect(revealEditorArea(arrangement, files)).toBe(id)
      expect(leaves(arrangement.get())).toHaveLength(2)
    } finally {
      canvas.remove()
    }
  }
)
