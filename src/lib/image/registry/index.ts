import { svgCode, svgDiagnostics } from '@src/lib/image/svg'
import { diagnosticSources } from '@src/lib/editorProblems/registry/contract'
import { imageDiagnostics } from '@src/lib/image/diagnostics'
import { lazy } from 'react'
import { contribute } from 'plankton'
import { defineEditorArea } from '@src/lib/editors/areas'
import {
  codeEditorsExtensionFacet,
  editorFileFormatsFacet,
} from '@src/lib/editors/registry/contract'
import { imageFormats } from '@src/lib/image/formats'
import { area, withFiles } from '@src/lib/workspaces/presets'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
} from '@src/lib/workspaces/registry/contract'

const image = defineEditorArea({
  id: 'image',
  label: 'Image',
  icon: 'camera',
  matches: ({ mediaType, representation }) =>
    imageFormats.some(
      (format) =>
        format.mediaType === mediaType &&
        format.representation === representation
    ),
  Component: lazy(() => import('@src/lib/image/ImageView')),
})

export const formats = imageFormats.map((format) =>
  contribute(editorFileFormatsFacet, () => format)
)

export default [
  formats,
  contribute(diagnosticSources, () => ({
    kind: 'binary' as const,
    read: ({ editor }) => imageDiagnostics(editor),
  })),
  contribute(diagnosticSources, () => ({
    kind: 'execution' as const,
    read: ({ editor }) => svgDiagnostics(editor),
  })),
  contribute(codeEditorsExtensionFacet, () => ({
    id: 'image.svg',
    matches: ({ mediaType }) => mediaType === 'image/svg+xml',
    extensions: svgCode,
  })),
  contribute(workspaceAreasFacet, () => image),
  contribute(workspaceDefinitionsFacet, () => ({
    workspace: {
      id: 'image.preview',
      label: image.label,
      defaultScope: 'file' as const,
      defaultVersion: 1,
      layout: withFiles(area(image.id, 'file')),
      fileRules: imageFormats.map(({ extension }) => ({
        kind: 'extension' as const,
        extension,
      })),
    },
  })),
]
