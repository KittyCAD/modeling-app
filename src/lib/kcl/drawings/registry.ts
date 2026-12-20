import { createElement } from 'react'
import { DrawingsView } from '@src/lib/kcl/drawings/DrawingsView'
import { defineEditorArea } from '@src/lib/editors/areas'
import type { createReadOnlyGeometry } from '@src/lib/kcl/execution/editorGeometry'

export function defineDrawingsArea(
  acquire: ReturnType<typeof createReadOnlyGeometry>
) {
  return defineEditorArea(({ editor, onDispose }) =>
    acquire(editor, onDispose)
  )({
    id: 'drawings.sheet',
    label: 'Drawings',
    icon: 'file',
    matches: ({ languageId }) => languageId === 'kcl',
    Component: ({ context }) => createElement(DrawingsView, context),
  })
}
