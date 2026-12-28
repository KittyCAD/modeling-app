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
import {
  type CloudStorageService,
  cloudStorageService,
} from '@src/lib/cloudProjects/registry/contract'
import { CloudApiError } from '@src/lib/cloudProjects/runtime/api'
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
import { createElement, useContext, useEffect, useState } from 'react'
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
import { AQUARIUM_VERSION } from '@src/lib/constants'
import { isOffline } from '@src/lib/networkStatus'
import { reportRejection } from '@src/lib/trap'

function useAquariumAccess(
  session: OpenProjectSession | undefined,
  cloud: CloudStorageService | undefined
) {
  const project = session?.project.value
  const id =
    project?.version?.versionId === AQUARIUM_VERSION
      ? cloudProjectId(project)
      : undefined
  const status = id && cloud?.projectListStatus.value
  const [result, setResult] = useState<{
    session: OpenProjectSession
    canEdit: boolean | 'failed'
  }>()
  const checked = result?.session === session ? result?.canEdit : undefined

  useEffect(() => {
    if (!session || !cloud || !id || status !== 'failed') {
      setResult(undefined)
      return
    }
    if (checked !== undefined) return
    const controller = new AbortController()
    const { signal } = controller
    void cloud.getProjectSharingInfo(id, signal).then(
      (info) => {
        if (!signal.aborted && info)
          setResult({ session, canEdit: info.access?.can_edit ?? 'failed' })
      },
      (error: unknown) => {
        if (signal.aborted) return
        const denied =
          error instanceof CloudApiError &&
          (error.status === 403 || error.status === 404)
        setResult({ session, canEdit: denied ? false : 'failed' })
      }
    )
    return () => controller.abort()
  }, [session, cloud, id, status, checked])

  if (status === 'loaded') {
    const canEdit = cloud?.projects.value.some(
      (entry) => entry.id === id && entry.access?.can_edit
    )
    return { canEdit }
  }
  if (status !== 'failed') return {}
  if (checked === 'failed') return { retry: () => setResult(undefined) }
  return { canEdit: checked }
}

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
      const { canEdit, retry } = useAquariumAccess(session, cloud)
      if (!session || !project || !cloud) return null
      const id = cloudProjectId(project)
      if (!id) return null
      const { version, contents } = project
      let copyPublished: (() => Promise<void>) | undefined
      if (version) {
        if (version.versionId !== AQUARIUM_VERSION) return null
        const router = observed.router.current.value
        if (!router) return null
        if (retry)
          return createElement(EditableCopyButton, {
            className,
            label: 'Retry access check',
            onClick: retry,
          })
        if (canEdit === undefined) return null
        if (canEdit) {
          return createElement(EditableCopyButton, {
            className,
            label: 'Open working copy',
            onClick: () => router.navigate(projectRoute(version.origin)),
          })
        }
        copyPublished = async () => {
          const selection = router.selection.peek()
          const { id: projectId } = await cloud.copyPublishedProject(project)
          const current = observed.projects.current
            .peek()
            ?.currentSession.peek()
          if (current !== session || router.selection.peek() !== selection)
            return
          await router.navigate(projectRoute({ type: 'cloud', projectId }))
        }
      }
      if (!project.metadata.readWriteAccess) {
        const onClick =
          copyPublished ??
          getEditableCopyAction(
            findHomeProjectByPath(observed.entries.value, contents.path),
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
