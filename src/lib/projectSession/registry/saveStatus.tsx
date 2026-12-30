import { useSignals } from '@preact/signals-react/runtime'
import {
  EditableCopyButton,
  getEditableCopyAction,
} from '@src/lib/cloudProjects/EditableCopyButton'
import { FileSaveStatus } from '@src/lib/projectSession/FileSaveStatus'
import { findCatalogProjectByPath } from '@src/lib/projectLibraries/catalog'
import { appHeaderStartItemsFacet } from '@src/lib/appHeader/registry/contract'
import { commandSystemService } from '@src/registry/contracts/commands'
import { homeProjectActionsService } from '@src/lib/homeProjects/registry/contract'
import { projectCatalogEntriesFacet } from '@src/lib/projectLibraries/registry/catalog'
import { projectSession } from '@src/registry/contracts/projectSession'
import { observe, observeService } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'

export default factory({
  key: 'project-session.save-status',
  dependencies: {
    session: observeService(projectSession),
    entries: observe(projectCatalogEntriesFacet),
    actions: observeService(homeProjectActionsService),
    commands: observeService(commandSystemService),
  },
  create: ({ session, entries, actions, commands }) => {
    function SaveStatusHeaderItem() {
      useSignals()
      const current = session.current.value
      const path = current?.project.value?.path
      if (!current || !path) return null

      const onCopy = getEditableCopyAction(
        findCatalogProjectByPath(entries.value, path),
        commands.current.value,
        actions.current.value
      )
      return (
        <FileSaveStatus
          project={current.project}
          storageFor={current.storageFor}
          retrySave={current.retrySave}
          readOnlyAction={onCopy && <EditableCopyButton onClick={onCopy} />}
        />
      )
    }
    return {
      items: [
        contribute(appHeaderStartItemsFacet, () => ({
          id: 'file-save-status',
          order: 20,
          Component: SaveStatusHeaderItem,
        })),
      ],
    }
  },
})
