import { newProjectService } from '@src/lib/homeProjects/registry/contract'
import type { ComposerAction } from '@src/lib/composer/registry/contract'
import { factory, contribute } from 'plankton'
import { observe, observeService } from '@src/registry/inputs'
import { authService } from '@src/lib/auth/registry/contract'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import {
  homeProjectEntriesFacet,
  homeProjectActionsService,
} from '@src/registry/contracts/homeProjects'
import {
  projectConnectionsService,
  zookeeperQuickPromptService,
  zookeeperHomeService,
} from '@src/lib/zookeeper/registry/contract'
import {
  composerBehaviorsFacet,
  type ComposerBehavior,
} from '@src/lib/composer/registry/contract'

export const chatBehavior = factory({
  key: 'zookeeper.composer',
  dependencies: {
    auth: observeService(authService),
    newProject: observeService(newProjectService),
    sessions: observeService(projectSessionService),
    connections: observeService(projectConnectionsService),
    home: observeService(zookeeperHomeService),
    quick: observeService(zookeeperQuickPromptService),
    projects: observe(homeProjectEntriesFacet),
    actions: observeService(homeProjectActionsService),
  },
  create(inputs) {
    const behavior: ComposerBehavior = {
      id: 'zookeeper',
      fallback: ({ surface, text }) => {
        const prompt = text.trim()
        if (surface === 'conversation' || !prompt || prompt.startsWith('/'))
          return []
        const auth = inputs.auth.current.value
        const account = auth?.user.value?.id
        if (!auth?.isLoggedIn.value || !account)
          return [
            {
              id: 'sign-in',
              label: 'Sign in to ask Zookeeper',
              disabled: true,
              run: () => false,
            },
          ]
        const session = inputs.sessions.current.value?.currentSession.value
        if (session) {
          const project = session.project.value
          const controller = inputs.connections.current.value?.forPath(
            project.contents.path
          )
          if (!controller || !project.metadata.readWriteAccess) return []
          return [
            {
              id: 'ask',
              label: 'Ask Zookeeper',
              description: project.metadata.title,
              message: true,
              run: (message) => {
                if (
                  inputs.connections.current
                    .peek()
                    ?.forPath(project.contents.path) !== controller ||
                  session.signal.aborted ||
                  inputs.sessions.current.peek()?.currentSession.peek() !==
                    session ||
                  auth.user.peek()?.id !== account
                )
                  return false
                inputs.home.current.peek()?.setPaneOpen(true)
                controller.sendOrQueue(message, undefined, [])
              },
            },
          ]
        }
        const actions = inputs.actions.current.value
        const quick = inputs.quick.current.value
        if (!quick) return []
        const destination = inputs.newProject.current.value?.destination()
        const create: ComposerAction[] = destination
          ? [
              {
                id: 'ask:new-project',
                label: 'Create new project and ask Zookeeper',
                description: destination.label,
                message: true,
                run: async (message) => {
                  const current = () =>
                    auth.isLoggedIn.peek() &&
                    auth.user.peek()?.id === account &&
                    quick === inputs.quick.current.peek() &&
                    !inputs.sessions.current.peek()?.currentSession.peek()
                  if (!current()) return false
                  const project = await destination.create()
                  if (!project) return false
                  if (!current()) return false
                  await quick.openWithPrompt(
                    project.path,
                    message,
                    project.address
                  )
                },
              },
            ]
          : []
        if (!actions) return create
        const choices = inputs.projects.value.filter(
          (p) => p.readWriteAccess && actions.canOpen(p)
        )
        if (!choices.length && !create.length)
          return [
            {
              id: 'missing-project',
              label: 'Open a writable project to ask Zookeeper',
              disabled: true,
              run: () => false,
            },
          ]
        return [
          ...create,
          ...choices.map(
            (p): ComposerAction => ({
              id: 'ask:' + p.id,
              label: 'Ask in ' + (p.title || p.name),
              description: 'Zookeeper',
              explicit: true,
              message: true,
              run: async (message) => {
                if (auth.user.peek()?.id !== account || !auth.isLoggedIn.peek())
                  return false
                const result = await actions.open(p)
                if (
                  !result ||
                  auth.user.peek()?.id !== account ||
                  quick !== inputs.quick.current.peek()
                )
                  return false
                const path =
                  result.localProjectPath ?? p.localProjectPath ?? p.projectPath
                if (!path)
                  return Promise.reject(
                    new Error(
                      'Open this project before starting a conversation.'
                    )
                  )
                await quick.openWithPrompt(path, message, result.address)
              },
            })
          ),
        ]
      },
    }
    return { items: [contribute(composerBehaviorsFacet, () => behavior)] }
  },
})
