import {
  EditableCopyButton,
  getEditableCopyAction,
} from '@src/lib/cloudProjects/EditableCopyButton'
import { findHomeProjectByPath } from '@src/lib/homeProjects'
import { commandSystemService } from '@src/registry/contracts/commands'
import {
  homeProjectActionsService,
  homeProjectEntriesFacet,
} from '@src/registry/contracts/homeProjects'
import { factory, contribute } from 'plankton'
import { inputs, observe, observeService } from '@src/registry/inputs'
import { computed, effect, signal, untracked } from '@preact/signals-core'
import { watchCloudEditorSession } from '@src/lib/cloudProjects/next/session'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import {
  editorsService,
  editorReadOnlyPoliciesFacet,
} from '@src/lib/editors/registry/contract'
import {
  type OpenProjectSession,
  projectSessionService,
} from '@src/lib/projectSession/next/contract'
import { cloudProjectId } from '@src/lib/projectSession/next/types'
import {
  editorSaveService,
  editorAutosavePoliciesFacet,
} from '@src/lib/save/registry/contract'
import { useSignals } from '@preact/signals-react/runtime'
import { createElement, useContext } from 'react'
import {
  ProjectHeaderSessionContext,
  projectHeaderControls,
} from '@src/lib/projectSession/next/headerContext'
import {
  appHeaderEndItemsFacet,
  type AppHeaderItemProps,
} from '@src/lib/appHeader/registry/contract'
import { CloudProjectStatus } from '@src/lib/cloudProjects/next/CloudProjectStatus'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { routerService } from '@src/lib/navigation/registry/contract'
import { selectedShell } from '@src/lib/navigation/selection'
import { projectRoute } from '@src/lib/navigation/paths'
import { PUBLISHED_VERSION } from '@src/lib/constants'
import { isOffline } from '@src/lib/networkStatus'
import { reportRejection } from '@src/lib/trap'

const extension = factory({
  key: 'cloud-projects.next-session',
  dependencies: {
    observed: inputs({
      entries: observe(homeProjectEntriesFacet),
      actions: observeService(homeProjectActionsService),
      commands: observeService(commandSystemService),
      projects: observeService(projectSessionService),
      cloud: observeService(cloudStorageService),
      editors: observeService(editorsService),
      saving: observeService(editorSaveService),
      router: observeService(routerService),
      tabs: observeService(workspaceTabsService),
    }),
  },
  create: ({ observed }) => {
    const offline = signal(isOffline())
    const updateNetwork = () => {
      offline.value = isOffline()
    }
    const cloudProject = computed(() => {
      const project = observed.projects.current.value?.currentProject.value
      const shell = selectedShell(observed.router.current.value)
      const id = project?.storage?.projectId
      return (
        project?.storage?.type === 'cloud' &&
        id !== undefined &&
        shell?.cloudId === encodeURIComponent(id) &&
        !shell.dialog
      )
    })
    // TODO: relax this restriction for cloud documents when a CRDT extension
    // provides offline editing and reconciliation on reconnect.
    const readOnly = (opening: OpenProjectSession | undefined) => {
      if (!offline.value) return false
      // A retained tab keeps its backing when another project owns the route.
      if (
        opening &&
        opening !== observed.projects.current.value?.currentSession.value
      )
        return opening.project.value.storage?.type === 'cloud'
      return cloudProject.value
    }
    function CloudStatusHeaderItem({ className }: AppHeaderItemProps) {
      useSignals()
      const session =
        useContext(ProjectHeaderSessionContext)?.session ??
        observed.projects.current.value?.currentSession.value
      const project = session?.project.value
      const cloud = observed.cloud.current.value
      if (!session || !project || !cloud) return null
      const id = cloudProjectId(project)
      if (!id) return null
      const { version } = project
      if (version?.versionId === PUBLISHED_VERSION) {
        const router = observed.router.current.value
        if (!router) return null
        return createElement(EditableCopyButton, {
          className,
          label: version.canOpenWorkingCopy ? 'Open working copy' : undefined,
          onClick: async () => {
            let projectId = id
            const copying = !version.canOpenWorkingCopy
            if (copying) {
              const selection = router.selection.peek()
              const copy = await cloud.copyPublishedProject(
                project.contents.path,
                project.metadata.title,
                project.metadata.defaultFile
              )
              if (router.selection.peek() !== selection) return
              projectId = copy.id
            }
            if (
              observed.projects.current.peek()?.currentSession.peek() !==
              session
            )
              return
            const target = projectRoute({ type: 'cloud', projectId })
            await router.navigate(target, { ifIdle: copying })
          },
        })
      }
      if (!project.storage) return null
      if (!project.metadata.readWriteAccess) {
        const onClick = getEditableCopyAction(
          findHomeProjectByPath(observed.entries.value, project.contents.path),
          observed.commands.current.value,
          observed.actions.current.value
        )
        if (onClick)
          return createElement(EditableCopyButton, { onClick, className })
      }
      return createElement(CloudProjectStatus, {
        status: cloud.saves.value.get(id)?.state,
        onRetry: () => {
          void cloud.retry(id).catch(reportRejection)
        },
        offline: offline.value,
        className,
      })
    }
    return {
      start: () => {
        window.addEventListener('online', updateNetwork)
        window.addEventListener('offline', updateNetwork)
        const stop = effect(() => {
          if (!cloudProject.value) return
          const projects = observed.projects.current.value
          const cloud = observed.cloud.current.value
          const editors = observed.editors.current.value
          const saving = observed.saving.current.value
          const session = projects?.currentSession.value
          if (!projects || !cloud || !editors || !saving || !session) return
          if (!session.project.peek().storage) return
          return untracked(() =>
            watchCloudEditorSession({
              cloud,
              session,
              projects,
              editors,
              saving,
              activeTab: computed(() => {
                const tabs = observed.tabs.current.value
                if (!tabs) return
                const id = tabs.activeId.value
                const tab = tabs.items.value.find((item) => item.id === id)
                if (tab && tab.scope !== 'global' && tab.opening === session)
                  return tab.id
              }),
            })
          )
        })
        return () => {
          window.removeEventListener('online', updateNetwork)
          window.removeEventListener('offline', updateNetwork)
          stop()
        }
      },
      items: [
        contribute(appHeaderEndItemsFacet, () => ({
          id: 'cloud-projects.status',
          requires: projectHeaderControls,
          workspacePlacement: 'start' as const,
          order: 20,
          Component: CloudStatusHeaderItem,
        })),
        contribute(editorAutosavePoliciesFacet, () => ({
          id: 'cloud.autosave',
          matches: '*' as const,
          required: cloudProject,
        })),
        contribute(editorReadOnlyPoliciesFacet, () => ({
          id: 'cloud.offline',
          matches: '*' as const,
          readOnly,
        })),
      ],
    }
  },
})

export default extension
