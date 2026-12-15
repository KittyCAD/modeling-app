import { contribute, factory, Facet } from 'plankton'
import { signal } from '@preact/signals-core'
import {
  editorLanguagesFacet,
  editorReadOnlyPoliciesFacet,
  editorViewsFacet,
} from '@src/lib/editors/registry/contract'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { observations as filesInput } from '@src/registry/contracts/fileOperations'
import { isDesktop } from '@src/lib/isDesktop'
import { createAnalysisClient } from '@src/lib/kcl/dfm/analysis'
import { kclView, type KclInputs } from '@src/lib/kcl/dfm/registry/kclView'
import { rhinoView } from '@src/lib/kcl/dfm/registry/rhinoView'

export function dfmPlugin(inputs: KclInputs) {
  if (!isDesktop()) return { items: [], zoo: [] }
  const zoo = new Facet(
    'dfm.zoo',
    (values: readonly boolean[]) => values.length > 0
  )
  const client = factory({
    create: () => {
      const { analyze, dispose } = createAnalysisClient()
      return { exports: analyze, dispose }
    },
  })
  const views = factory({
    dependencies: { analyze: client, files: filesInput },
    create: ({ analyze, files }, scope) => {
      const active = scope.observe(zoo)
      const kcl = kclView(analyze, inputs, () => active.value)
      const rhino = rhinoView(
        analyze,
        () => files.fileOperationsService.current.value
      )
      return {
        items: [
          contribute(editorViewsFacet, () => kcl),
          contribute(editorViewsFacet, () => rhino),
        ],
      }
    },
  })
  const readOnly = signal(true)
  return {
    zoo: [contribute(zoo, () => true)],
    items: [
      // Disabling the viewer must never enable editing the decoded binary document.
      contribute(editorReadOnlyPoliciesFacet, () => ({
        id: 'rhino.binary',
        matches: '.3dm' as const,
        readOnly,
      })),
      createZdsPlugin({
        id: 'dfm',
        title: 'DfM',
        description: 'Inspect blind and through holes in KCL and Rhino models.',
        defaultSetting: 'off',
        items: [
          contribute(editorLanguagesFacet, () => ({
            id: 'rhino',
            matches: '.3dm' as const,
          })),
          views,
        ],
      }),
    ],
  }
}
