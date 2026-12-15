import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import { contribute, factory, Facet, type Factory } from 'plankton'
import { signal } from '@preact/signals-core'
import {
  editorLanguagesFacet,
  editorReadOnlyPoliciesFacet,
  editorViewsFacet,
} from '@src/lib/editors/registry/contract'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { observations as filesInput } from '@src/registry/contracts/fileOperations'
import { settingsFacet } from '@src/registry/contracts/settings'
import { defineBooleanExtensionSetting } from '@src/lib/settings/extensionSettings'
import { isDesktop } from '@src/lib/isDesktop'
import { createAnalysisClient } from '@src/lib/kcl/dfm/analysis'
import { kclView, type KclInputs } from '@src/lib/kcl/dfm/registry/kclView'
import { rhinoView } from '@src/lib/kcl/dfm/registry/rhinoView'

const zoo = new Facet(
  'dfm.zoo',
  (values: readonly boolean[]) => values.length > 0
)
export const dfmZoo = contribute(zoo, () => true)

export function dfmPlugin(geometry: Factory<KclInputs>) {
  const client = factory({
    create: () => {
      const { analyze, dispose } = createAnalysisClient()
      return { exports: analyze, dispose }
    },
  })
  const views = factory({
    dependencies: { analyze: client, files: filesInput, geometry },
    create: ({ analyze, files, geometry }, scope) => {
      const active = scope.observe(zoo)
      const kcl = kclView(analyze, geometry, () => active.value)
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
  const editors = withProjectShellFeature(
    [
      contribute(editorLanguagesFacet, () => ({
        id: 'rhino',
        matches: '.3dm' as const,
      })),
      views,
    ],
    'dfm'
  )

  // Home builds its settings actor before the project shell can install its editors.
  const preferences = contribute(settingsFacet, () => ({
    modeling: {
      dfmAutoRender: defineBooleanExtensionSetting({
        title: 'DfM auto-render',
        description:
          'Automatically run KCL through the Zoo engine when a DfM view opens and after edits.',
        defaultValue: false,
        commandConfig: { inputType: 'boolean' },
        hideOnLevel: 'project',
        userToml: { sectionKey: 'modeling', tomlKey: 'dfm_auto_render' },
      }),
    },
  }))
  const plugin = createZdsPlugin({
    id: 'dfm',
    title: 'DfM',
    description: 'Inspect blind and through holes in KCL and Rhino models.',
    defaultSetting: 'off',
    items: [editors],
  })
  // Disabling the viewer must never enable editing the decoded binary document.
  const readOnly = signal(true)
  const protectRhino = contribute(editorReadOnlyPoliciesFacet, () => ({
    id: 'rhino.binary',
    matches: '.3dm' as const,
    readOnly,
  }))
  return factory({
    create: () => ({
      items: isDesktop() ? [protectRhino, preferences, plugin] : [],
    }),
  })
}
