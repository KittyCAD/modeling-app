import type { RefObject } from 'react'
import { useApp } from '@src/lib/boot'
import { homeComposerPrompts } from '@src/lib/zookeeper/registry/composer'
import {
  createProjectForm,
  createProjectInLibrary,
  type ProjectDetails,
} from '@src/lib/homeProjects/createProject'
import { DEFAULT_PROJECT_NAME } from '@src/lib/constants'
import { getProjectDisplayName } from '@src/lib/projectDisplayName'
import { err } from '@src/lib/trap'
import { useRecentChatNavigation } from '@src/lib/zookeeper/components/useRecentChatNavigation'
import { loadProjectChat } from '@src/lib/zookeeper/components/ProjectChat'
import { routerService } from '@src/lib/navigation/registry/contract'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import type { ComposerPrompt } from '@src/lib/zookeeper/components/composerDraft'

type ProjectActivity = ComposerPrompt['draft']['projectActivity']

export function useNewProjectChat({
  commandBarAnchor,
  onError,
  projectActivity,
}: {
  commandBarAnchor?: RefObject<HTMLElement | null>
  onError?: (message: string) => void
  projectActivity?: ProjectActivity
}) {
  const app = useApp()
  const navigation = useRecentChatNavigation()

  const start = createProjectChatStarter({
    app,
    commandBarAnchor,
    onError,
    projectActivity,
    openNewProject: navigation.openNewProject,
  })
  return { navigation, start }
}

function createProjectChatStarter({
  app,
  commandBarAnchor,
  onError,
  projectActivity,
  openNewProject,
}: {
  app: Pick<
    ReturnType<typeof useApp>,
    | 'settings'
    | 'commands'
    | 'registry'
    | 'auth'
    | 'getCreateProjectLibraryTargets'
    | 'currentProjectLibraryIdSignal'
  >
  commandBarAnchor?: RefObject<HTMLElement | null>
  onError?: (message: string) => void
  projectActivity?: ProjectActivity
  openNewProject: ReturnType<typeof useRecentChatNavigation>['openNewProject']
}) {
  function defaultUnits() {
    return app.settings.current
      .peek()
      .modeling.defaultUnit.getFallback('project')
  }

  function askForProject(title?: string) {
    const commands = app.commands
    if (!commands.actor.getSnapshot().matches('Closed')) {
      onError?.('Finish the current command, then try again.')
      return
    }
    const details = Promise.withResolvers<ProjectDetails | undefined>()
    const command = createProjectForm({
      getTargets: app.getCreateProjectLibraryTargets,
      getCurrentLibraryId: () => app.currentProjectLibraryIdSignal.peek(),
      getDefaultUnits: defaultUnits,
      commandBarAnchor,
      defaultTitle: title ? () => title : undefined,
      onSubmit: details.resolve,
    })
    commands.send({ type: 'Open' })
    const subscription = commands.actor.subscribe((snapshot) => {
      if (snapshot.matches('Closed')) {
        subscription.unsubscribe()
        details.resolve(undefined)
      }
    })
    commands.send({ type: 'Select command', data: { command } })
    return details.promise
  }

  return async function start(
    text: string,
    mode: string | undefined,
    attachments: File[],
    title?: string
  ): Promise<boolean> {
    const handoff = app.registry.required(homeComposerPrompts)
    const { revision } = handoff.homeChat.peek()
    let owner = projectActivity?.peek()
    if (
      owner?.kind === 'working' ||
      handoff.isCreatingProject(revision) ||
      !app.auth.isLoggedIn.peek()
    )
      return false
    const router = app.registry.required(routerService)
    const from = router.selection.peek()
    const accountId = app.auth.user.peek()?.id
    const token = app.auth.token.peek()
    // A newer visit can be loading while Home is still the visible route.
    const latest = app.registry.optional(workspaceTabsService)?.beginVisit()
    router.cancelPending()
    const sameDraft = () =>
      projectActivity?.peek() === owner &&
      app.auth.user.peek()?.id === accountId &&
      app.auth.token.peek() === token &&
      app.auth.isLoggedIn.peek()
    const isCurrent = () =>
      latest?.() !== false &&
      handoff.homeChat.peek().revision === revision &&
      router.selection.peek() === from &&
      sameDraft()
    const showError = (message: string, hint = '') => {
      if (!isCurrent()) return
      if (onError) onError(message)
      else if (projectActivity)
        projectActivity.value = { kind: 'error', message: message + hint }
    }
    if (!app.getCreateProjectLibraryTargets().length) {
      showError('Add a writable project library before starting a design.')
      return false
    }
    const details = await askForProject(title)
    if (!details || !isCurrent()) return false
    const finishCreation = handoff.beginProjectCreation(revision)
    if (!finishCreation) return false

    if (projectActivity) {
      owner = { kind: 'working', message: 'Creating project…' }
      projectActivity.value = owner
    }
    let opened = false
    let createdName: string | undefined
    try {
      await loadProjectChat()
      if (!isCurrent()) return false
      const project = await createProjectInLibrary(
        details,
        app.getCreateProjectLibraryTargets(),
        DEFAULT_PROJECT_NAME,
        defaultUnits()
      )
      if (project instanceof Error) {
        showError(project.message)
        return false
      }
      if (!project?.default_file) {
        showError(
          'Could not create the project.',
          ' Your prompt is still here.'
        )
        return false
      }
      createdName = getProjectDisplayName(project)
      if (!isCurrent()) return false
      const ref =
        project.address.type === 'cloud'
          ? { kind: 'cloud' as const, id: project.address.projectId }
          : { kind: 'local' as const, path: project.address.path }
      opened = await openNewProject(ref, {
        projectPath: project.path,
        text,
        mode,
        attachments,
      })
      return opened
    } catch (cause) {
      err(cause)
      if (!createdName || !projectActivity)
        showError(
          'Could not open the new project.',
          ' Your prompt is still here.'
        )
      return false
    } finally {
      finishCreation()
      // Another visit can interrupt either creation or the subsequent
      // open. Don't leave the composer suggesting a second project.
      if (projectActivity && !opened && createdName && sameDraft()) {
        projectActivity.value = {
          kind: 'error',
          message: `Created ${createdName}. Open it from Projects to send your prompt.`,
        }
      } else if (projectActivity && projectActivity.peek() === owner) {
        projectActivity.value = undefined
      }
    }
  }
}
