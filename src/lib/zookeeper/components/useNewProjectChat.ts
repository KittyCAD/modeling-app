import {
  type RefObject,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react'
import { useApp } from '@src/lib/boot'
import { homeComposerPrompts } from '@src/lib/zookeeper/registry/composer'
import {
  createProjectForm,
  createProjectInLibrary,
  type ProjectDetails,
} from '@src/lib/homeProjects/createProject'
import { DEFAULT_PROJECT_NAME } from '@src/lib/constants'
import { err } from '@src/lib/trap'
import { useRecentChatNavigation } from '@src/lib/zookeeper/components/useRecentChatNavigation'
import { loadProjectChat } from '@src/lib/zookeeper/components/ProjectChat'
import { routerService } from '@src/lib/navigation/registry/contract'

type ProjectActivity = {
  revision: number
  kind: 'working' | 'error'
  message: string
}

export function useNewProjectChat({
  commandBarAnchor,
  onError,
}: {
  commandBarAnchor?: RefObject<HTMLElement | null>
  onError?: (message: string) => void
}) {
  const app = useApp()
  const navigation = useRecentChatNavigation()
  const [projectActivity, setProjectActivity] = useState<ProjectActivity>()
  const homeChat = app.registry.optional(homeComposerPrompts)?.homeChat.value
  const activity =
    projectActivity?.revision === homeChat?.revision
      ? projectActivity
      : undefined

  const start = createProjectChatStarter({
    app,
    commandBarAnchor,
    onError,
    setProjectActivity,
    openNewProject: navigation.openNewProject,
  })
  return { navigation, start, activity }
}

function createProjectChatStarter({
  app,
  commandBarAnchor,
  onError,
  setProjectActivity,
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
  setProjectActivity: Dispatch<SetStateAction<ProjectActivity | undefined>>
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
    if (
      handoff.creatingProject.peek() === revision ||
      !app.auth.isLoggedIn.peek()
    )
      return false
    const router = app.registry.required(routerService)
    const from = router.selection.peek()
    const accountId = app.auth.user.peek()?.id
    const token = app.auth.token.peek()
    const isCurrent = () =>
      handoff.homeChat.peek().revision === revision &&
      router.selection.peek() === from &&
      app.auth.user.peek()?.id === accountId &&
      app.auth.token.peek() === token &&
      app.auth.isLoggedIn.peek()
    const showError = (message: string, hint = '') => {
      if (!isCurrent()) return
      if (onError) onError(message)
      else
        setProjectActivity({ revision, kind: 'error', message: message + hint })
    }
    if (!app.getCreateProjectLibraryTargets().length) {
      showError('Add a writable project library before starting a design.')
      return false
    }
    const details = await askForProject(title)
    if (!details || !isCurrent() || handoff.creatingProject.peek() === revision)
      return false

    handoff.creatingProject.value = revision
    setProjectActivity({
      revision,
      kind: 'working',
      message: 'Creating project…',
    })
    let opened = false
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
      showError(
        'Could not open the new project.',
        ' Your prompt is still here.'
      )
      return false
    } finally {
      if (handoff.creatingProject.peek() === revision)
        handoff.creatingProject.value = undefined
      // The router can resolve before Home unmounts. Don't replay the logo.
      if (!opened) {
        setProjectActivity((current) =>
          current?.revision === revision && current.kind === 'working'
            ? undefined
            : current
        )
      }
    }
  }
}
