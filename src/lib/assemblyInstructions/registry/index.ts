import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
import { computed } from '@preact/signals-core'
import { createElement, lazy } from 'react'
import { contribute, factory } from 'plankton'
import { area, withFiles } from '@src/lib/workspaces/presets'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
} from '@src/lib/workspaces/registry/contract'
import { defineEditorArea } from '@src/lib/editors/areas'
import { executionContext } from '@src/lib/executors/context'
import {
  defineExecutorCapability,
  executorCapabilityFacet,
  observations as executorInputs,
  type ExecutorRunContext,
} from '@src/lib/executors/registry/contract'
import { createScenePresentationPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import { kclExecutionSettingsFactory } from '@src/lib/kcl/scene/executionSettingsRegistry'
import projectSourcesExtension from '@src/lib/projectSession/registry/sources'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import { observations as wasmInputs } from '@src/registry/contracts/wasm'
import { observations as settingsInputs } from '@src/registry/contracts/settings'
import { observations as authInputs } from '@src/lib/auth/registry/contract'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { observations as projectInputs } from '@src/lib/projectSession/next/contract'
import { projectDocumentLinks } from '@src/lib/markdown/projectLinks'

import {
  executeInstructions,
  type InstructionsResult,
} from '@src/lib/assemblyInstructions/execute'
export type { InstructionsResult } from '@src/lib/assemblyInstructions/execute'

import legacyGuideView from '@src/lib/assemblyInstructions/registry/legacyGuideView'
import { workspaceGuide } from '@src/lib/assemblyInstructions/registry/workspaceGuide'
import { assemblyGuidePane } from '@src/lib/assemblyInstructions/registry/guidePane'

const Panel = lazy(() => import('../InstructionsView'))
const guideFile = ({ src }: { src: string }) =>
  /(?:^|[\\/])instructions[\\/][^\\/]+[\\/][^\\/:]+\.json$/i.test(src)
const matches = ({ src }: { src: string }) =>
  /\.kcl$/i.test(src) || guideFile({ src })
const guideWorkspace = contribute(
  workspaceDefinitionsFacet,
  (): WorkspaceCandidate => ({
    workspace: {
      id: 'assembly-instructions',
      label: 'Assembly Instructions',
      defaultScope: 'file',
      defaultVersion: 1,
      layout: withFiles(area('guide', 'file', 'assembly-instructions.guide')),
    },
    matches: ({ tab }) =>
      tab.scope === 'file' && guideFile({ src: tab.file.path }),
    priority: 2,
  })
)
const extension = factory({
  dependencies: {
    links: projectDocumentLinks,
    projects: projectInputs,
    sources: projectSourcesExtension,
    wasm: wasmInputs,
    executors: executorInputs,
    settings: settingsInputs,
    auth: authInputs,
    native: kclExecutionSettingsFactory,
  },
  create: ({
    links,
    projects,
    sources,
    wasm,
    executors,
    settings,
    auth,
    native,
  }) => {
    const preferences = createScenePresentationPreferences(
      () => settings.settingsService.required().current.value
    )
    const capability = defineExecutorCapability({
      id: 'assembly-instructions.render',
      matches,
      revision: computed(() => [
        sources.revision.value,
        native.executeRevision.value,
      ]),
      async execute(
        contents: string,
        context: ExecutorRunContext
      ): Promise<InstructionsResult | Error> {
        return executeInstructions({
          ...context,
          contents,
          capture: sources.capture,
          projectRoot:
            projects.projectSessionService.current.value?.currentProject.peek()
              ?.contents.path,
          wasm: wasm.wasmPromiseFacet.value,
          settings: settings.settingsService.required(),
          native,
          token: auth.authService.current.value?.token.peek(),
        })
      },
    })
    const defineArea = defineEditorArea(
      executionContext(capability, () => executors.executorsService.required())
    )
    const modes = [
      { id: 'assembly-instructions', matches: '.kcl' as const, priority: -200 },
      { id: 'assembly-instructions.guide', matches: guideFile, priority: 100 },
    ]
    return {
      dispose: preferences.dispose,
      items: [
        contribute(executorCapabilityFacet, () => capability),
        ...modes.map((mode) =>
          contribute(workspaceAreasFacet, () =>
            defineArea({
              ...mode,
              label: 'Assembly Instructions',
              icon: 'file',
              Component: ({ context, active }) =>
                createElement(Panel, {
                  ...context,
                  preferences: preferences.localRenderer,
                  active,
                  links,
                  capability,
                }),
            })
          )
        ),
      ],
    }
  },
})
export default createZdsPlugin({
  id: 'assemblyInstructions',
  title: 'Assembly Instructions',
  description:
    'Read assembly guides with interactive part placement and section views.',
  items: [
    assemblyGuidePane,
    legacyGuideView,
    withProjectShellFeature(
      [extension, guideWorkspace, workspaceGuide],
      'assembly-instructions'
    ),
  ],
})
