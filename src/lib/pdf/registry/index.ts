import { lazy } from 'react'
import { contribute } from 'plankton'
import { defineEditorArea } from '@src/lib/editors/areas'
import { editorFileFormatsFacet } from '@src/lib/editors/registry/contract'
import { area, withFiles } from '@src/lib/workspaces/presets'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
} from '@src/lib/workspaces/registry/contract'

const pdf = defineEditorArea({
  id: 'pdf',
  label: 'PDF',
  icon: 'file',
  matches: ({ mediaType, representation }) =>
    mediaType === 'application/pdf' && representation === 'binary',
  Component: lazy(() => import('@src/lib/pdf/PdfView')),
})

export default [
  contribute(editorFileFormatsFacet, () => ({
    extension: '.pdf' as const,
    representation: 'binary' as const,
    mediaType: 'application/pdf',
  })),
  contribute(workspaceAreasFacet, () => pdf),
  contribute(workspaceDefinitionsFacet, () => ({
    workspace: {
      id: 'pdf.preview',
      label: pdf.label,
      defaultScope: 'project' as const,
      defaultVersion: 1,
      layout: withFiles(area(pdf.id, 'file')),
      fileRules: [{ kind: 'extension' as const, extension: '.pdf' }],
    },
  })),
]
