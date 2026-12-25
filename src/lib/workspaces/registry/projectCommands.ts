import { computed } from '@preact/signals-core'
import { factory } from 'plankton'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { observeService } from '@src/registry/inputs'

/** Only direct editing commands are restricted. The project's storage and Zookeeper remain writable. */
export const projectCommandsHidden = factory({
  dependencies: { tabs: observeService(workspaceTabsService) },
  create: ({ tabs }) => ({
    exports: computed(
      () =>
        tabs.current.value?.selection.value?.workspace.projectCommands ===
        'hidden'
    ),
  }),
})
