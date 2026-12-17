import {
  executorsService,
  executorCapabilityFacet,
} from '@src/lib/executors/registry/contract'
import { KCL_EXECUTION_CAPABILITY_ID } from '@src/lib/kcl/execution/executor'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'
import type { Editor } from '@src/lib/editors/registry/contract'
import { statusBarGlobalItemsFacet } from '@src/registry/contracts/statusBar'
import { computed } from '@preact/signals-core'
import type { Registry } from 'plankton'
import {
  appHeaderStartItemsFacet,
  appHeaderEndItemsFacet,
} from '@src/lib/appHeader/registry/contract'
import {
  editorsService,
  editorNamingService,
  editorTabIndicatorsFacet,
} from '@src/lib/editors/registry/contract'
import { OPEN_EDITOR_COMMAND } from '@src/lib/editors/commands'
import type { CommandSystemService } from '@src/registry/contracts/commands'
import { projectSessionService } from '@src/lib/projectSession/next/contract'

export function projectShellInputs(
  registry: Registry,
  commands: Pick<CommandSystemService, 'send'>
) {
  return {
    commands,
    wasm: registry.observe(wasmPromiseFacet),
    save: computed(() => registry.optional(editorSaveService)),
    renderEditor(editor: Editor) {
      const executor = registry
        .optional(executorsService)
        ?.executors.value.find((candidate) => candidate.editor === editor)
      const capability = registry
        .observe(executorCapabilityFacet)
        .value.find(({ id }) => id === KCL_EXECUTION_CAPABILITY_ID)
      return executor && capability ? () => executor.run(capability) : undefined
    },
    session: computed(
      () => registry.optional(projectSessionService)?.currentSession.value
    ),
    header: {
      start: registry.observe(appHeaderStartItemsFacet),
      end: registry.observe(appHeaderEndItemsFacet),
    },
    editors: computed(() => registry.required(editorsService)),
    naming: computed(() => registry.optional(editorNamingService)),
    globalStatusItems: registry.observe(statusBarGlobalItemsFacet),
    indicators: registry.observe(editorTabIndicatorsFacet),
    openEditor: () =>
      commands.send({
        type: 'Find and select command',
        data: {
          name: OPEN_EDITOR_COMMAND.name,
          groupId: OPEN_EDITOR_COMMAND.groupId,
        },
      }),
  }
}
export type ProjectShellInputs = ReturnType<typeof projectShellInputs>
