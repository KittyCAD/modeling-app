import { useSignals } from '@preact/signals-react/runtime'
import { UndoRedoButtons } from '@src/lib/projectSession/UndoRedoButtons'
import { PATHS } from '@src/lib/paths'
import { appHeaderStartItemsFacet } from '@src/lib/appHeader/registry/contract'
import {
  keymapScopesFacet,
  keymapService,
} from '@src/registry/contracts/keymap'
import { projectSession } from '@src/registry/contracts/projectSession'
import { routerService } from '@src/registry/contracts/router'
import { observe, observeService } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'

export default factory({
  key: 'project-session.legacy-history',
  dependencies: {
    session: observeService(projectSession),
    router: observeService(routerService),
    keymap: observeService(keymapService),
    keymapScopes: observe(keymapScopesFacet),
  },
  create: ({ session, router, keymap, keymapScopes }) => {
    function LegacyProjectHistory() {
      useSignals()
      if (
        !router.current.value?.location.value.pathname.startsWith(
          `${PATHS.FILE}/`
        )
      )
        return null
      const editor = session.current.value?.project.value?.executingEditor.value
      if (!editor) return null

      return (
        <UndoRedoButtons
          keymap={keymap.current.value}
          keymapScopes={keymapScopes.value}
          data-testid="app-header-undo-redo"
          kclManager={editor}
          className="flex items-center px-2 border-x border-chalkboard-30 dark:border-chalkboard-80"
        />
      )
    }
    return {
      items: [
        contribute(appHeaderStartItemsFacet, () => ({
          id: 'project.history',
          order: 1,
          Component: LegacyProjectHistory,
        })),
      ],
    }
  },
})
