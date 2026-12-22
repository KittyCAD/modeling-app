import { lazy } from 'react'
import { contribute } from 'plankton'
import { defineEditorArea } from '@src/lib/editors/areas'
import { binaryExtensions, imageExtensions } from '@src/lib/image/formats'
import { area, withFiles } from '@src/lib/workspaces/presets'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
} from '@src/lib/workspaces/registry/contract'

const image = defineEditorArea({
  id: 'image',
  label: 'Image',
  icon: 'camera',
  binaryExtensions,
  matches: '.svg',
  Component: lazy(() => import('@src/lib/image/ImageView')),
})

export default [
  contribute(workspaceAreasFacet, () => image),
  contribute(workspaceDefinitionsFacet, () => ({
    workspace: {
      id: 'image.preview',
      label: image.label,
      defaultScope: 'file' as const,
      defaultVersion: 1,
      layout: withFiles(area(image.id, 'file')),
      fileRules: imageExtensions.map((extension) => ({
        kind: 'extension' as const,
        extension,
      })),
    },
  })),
]
