import { Dialog } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import {
  HeaderMenuItems,
  type HeaderMenuItem,
} from '@src/lib/appHeader/HeaderMenu'
import { useApp } from '@src/lib/boot'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import {
  projectActionGroups,
  projectMenuItems,
} from '@src/lib/projectSession/next/ProjectMenu/ProjectMenuView'
import { projectMenuItemsFacet } from '@src/lib/projectSession/next/projectMenu'
import { reportRejection } from '@src/lib/trap'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { isHomePreview, type WorkspaceTab } from '@src/lib/workspaces/tabs'

export type TabMenuPosition = Pick<WorkspaceTab, 'id' | 'href'> & {
  left: number
  top: number
}

export function WorkspaceTabMenu({
  tab,
  position: { left, top },
  title,
  close,
}: {
  tab: WorkspaceTab
  position: TabMenuPosition
  title: string
  close: () => void
}) {
  useSignals()
  const { registry } = useApp()
  const tabs = registry.required(workspaceTabsService)
  const actions: HeaderMenuItem[] = [
    {
      id: 'clone',
      Element: 'button',
      onClick: () => void tabs.cloneTab(tab).catch(reportRejection),
      children: (
        <>
          <CustomIcon name="clone" aria-hidden className="size-4" />
          Clone
        </>
      ),
    },
    {
      id: 'close',
      Element: 'button',
      onClick: () => void tabs.closeTab(tab.id).catch(reportRejection),
      children: (
        <>
          <CustomIcon name="close" aria-hidden className="size-4" />
          Close
        </>
      ),
    },
  ]
  // Project commands need the active session. Tab actions also work in the background.
  const project =
    tab.scope !== 'global' &&
    !isHomePreview(tab) &&
    tab.id === tabs.activeId.value &&
    registry.optional(projectSessionService)?.currentSession.value ===
      tab.opening &&
    tabs.selection.value?.workspace.projectCommands !== 'hidden'
  const groups = project
    ? projectActionGroups(
        projectMenuItems(registry.get(projectMenuItemsFacet), tab.opening)
      )
    : []
  return (
    <Dialog open onClose={close} className="relative z-50">
      <Dialog.Panel
        data-testid={project ? 'project-tab-menu' : 'workspace-tab-menu'}
        onKeyDownCapture={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            close()
          }
        }}
        className={`studio-menu fixed ${project ? 'w-60' : 'w-40'} max-w-[95vw] overflow-y-auto p-1 [-webkit-app-region:no-drag]`}
        style={{
          left: Math.max(4, Math.min(left, innerWidth - (project ? 244 : 164))),
          top,
          maxHeight: 'calc(100vh - ' + (top + 8) + 'px)',
        }}
      >
        <Dialog.Title
          className={
            project
              ? 'truncate px-2 py-1 text-xs font-medium text-2'
              : 'sr-only'
          }
        >
          {title}
        </Dialog.Title>
        <HeaderMenuItems groups={[actions, ...groups]} close={close} />
      </Dialog.Panel>
    </Dialog>
  )
}
