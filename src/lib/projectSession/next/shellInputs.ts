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
