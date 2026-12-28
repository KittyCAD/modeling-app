import { contribute } from 'plankton'
import { lazy } from 'react'
import { defineEditorArea } from '@src/lib/editors/areas'
import { editorFileFormatsFacet } from '@src/lib/editors/registry/contract'
import { area, withFiles } from '@src/lib/workspaces/presets'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
} from '@src/lib/workspaces/registry/contract'

const format = {
  extension: '.pdf',
  representation: 'binary',
  mediaType: 'application/pdf',
} as const

const pdf = defineEditorArea({
  id: 'pdf',
  label: 'PDF',
  matches: ({ mediaType, representation }) =>
    representation === format.representation && mediaType === format.mediaType,
  Component: lazy(() => import('@src/lib/pdf/PdfView')),
})

export default [
  contribute(editorFileFormatsFacet, () => format),
  contribute(workspaceAreasFacet, () => pdf),
  contribute(workspaceDefinitionsFacet, () => ({
    workspace: {
      id: 'pdf.preview',
      label: pdf.label,
      defaultScope: 'project' as const,
      defaultVersion: 1,
      layout: withFiles(area(pdf.id, 'file')),
      fileRules: [{ kind: 'extension' as const, extension: format.extension }],
    },
  })),
]
