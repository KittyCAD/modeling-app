import { signal } from '@preact/signals-core'
import { createElement } from 'react'
import { contribute, factory } from 'plankton'
import {
  editorReadOnlyPoliciesFacet,
  editorViewsFacet,
} from '@src/lib/editors/registry/contract'
import { defineEditorView } from '@src/lib/editors/views'
import { PngView } from '@src/lib/png/PngView'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import { editorOnSaveFacet } from '@src/lib/save/registry/contract'
import { observations as fileOperationsObservations } from '@src/registry/contracts/fileOperations'

const pngFiles = '.png' as const

const extension = factory({
  dependencies: { files: fileOperationsObservations },
  create: ({ files }) => {
    const readFile = (src: string) =>
      files.fileOperationsService.required().readFile(src)
    const preview = defineEditorView({
      id: 'png.image',
      label: 'Image',
      matches: pngFiles,
      Component: ({ editor }) => createElement(PngView, { editor, readFile }),
    })
    return {
      items: [
        contribute(editorViewsFacet, () => preview),
        contribute(editorReadOnlyPoliciesFacet, () => ({
          id: 'png.readOnly',
          matches: pngFiles,
          readOnly: signal(true),
        })),
        // Explicit Save must stop before the text persistence step.
        contribute(editorOnSaveFacet, () => ({
          id: 'png.preventTextSave',
          matches: pngFiles,
          order: -200,
          onSave: () => new Error('PNG images are read-only.'),
        })),
      ],
    }
  },
})

export default withProjectShellFeature(extension, 'png')
