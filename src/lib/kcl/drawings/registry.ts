import { createElement } from 'react'
import { DrawingsView } from '@src/lib/kcl/drawings/DrawingsView'
import { defineEditorArea } from '@src/lib/editors/areas'
import type { BindGeometry } from '@src/lib/kcl/registry/geometry'

export function defineDrawingsArea(bindGeometry: BindGeometry) {
  return defineEditorArea(bindGeometry)({
    id: 'drawings.sheet',
    label: 'Drawings',
    icon: 'file',
    matches: ({ languageId }) => languageId === 'kcl',
    Component: ({ context }) => createElement(DrawingsView, context),
  })
}
