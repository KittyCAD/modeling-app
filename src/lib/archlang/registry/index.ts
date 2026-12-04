import { createElement } from 'react'
import {
  archLangExecutorCapability,
  archLangExtension,
} from '@src/lib/archlang/executor'
import { ArchLangView, archLangViews } from '@src/lib/archlang/ArchLangView'
import {
  type EditorLanguage,
  editorLanguagesFacet,
  editorViewsFacet,
} from '@src/lib/editors/registry/contract'
import { defineEditorView } from '@src/lib/editors/views'
import { executionContext } from '@src/lib/executors/context'
import {
  executorCapabilityFacet,
  observations as executorObservations,
} from '@src/lib/executors/registry/contract'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import { contribute, factory } from 'plankton'

const extension = factory({
  dependencies: { executors: executorObservations },
  create: ({ executors }) => {
    const defineView = defineEditorView(
      executionContext(
        archLangExecutorCapability,
        () => executors.executorsService.required(),
        () => true
      )
    )

    return {
      items: [
        contribute(
          editorLanguagesFacet,
          (): EditorLanguage => ({
            id: 'archlang',
            matches: archLangExtension,
          })
        ),
        contribute(executorCapabilityFacet, () => archLangExecutorCapability),
        ...archLangViews.map(({ mode, label }) => {
          const view = defineView({
            id: `archlang.${mode}`,
            label,
            matches: archLangExtension,
            priority: mode === 'plan' ? 1 : 0,
            Component: ({ context }) =>
              createElement(ArchLangView, { mode, result: context.result }),
          })
          return contribute(editorViewsFacet, () => view)
        }),
      ],
    }
  },
})

export default withProjectShellFeature(extension, 'archlang')
