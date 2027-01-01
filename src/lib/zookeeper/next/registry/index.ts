import { fixError } from '@src/lib/zookeeper/registry/fixError'
import { projectNaming } from '@src/lib/zookeeper/registry/projectNaming'
import { skillResources } from '@src/lib/zookeeper/registry/skillResources'
import { chatBehavior } from '@src/lib/zookeeper/registry/chatBehavior'
import { promptActivity } from '@src/lib/zookeeper/promptActivity'
import { replyContributions } from '@src/lib/zookeeper/registry/replies'
import { authService } from '@src/lib/auth/registry/contract'
import { createConversationCatalog } from '@src/lib/zookeeper/next/conversationCatalog'
import { projectBindings } from '@src/lib/zookeeper/registry/projects'
import { billableUsage } from '@src/lib/billing/registry/contract'
import { drafts } from '@src/lib/zookeeper/drafts'
import { homeProjectEntriesFacet } from '@src/registry/contracts/homeProjects'
import { readProjectConversationIds } from '@src/lib/zookeeper/zookeeperConversationStore'
import { factory, provide, contribute } from 'plankton'
import { effect, signal } from '@preact/signals-core'
import { observe, observeService } from '@src/registry/inputs'
import { personalStorage } from '@src/lib/resources/registry/personal'
import {
  workspaceAreasFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { routerService } from '@src/lib/navigation/registry/contract'
import { launchFacet } from '@src/lib/navigation/registry/launch'
import { promptLaunch } from '@src/lib/zookeeper/registry/launch'
import { workspaceVisibilityService } from '@src/lib/workspaces/registry/visibility'
import {
  matchesChatProject,
  chatDestination,
} from '@src/lib/zookeeper/registry/chatNavigation'
import {
  chats,
  recentChats,
  type Destination,
  type Recent,
} from '@src/lib/zookeeper/chats'
import { zookeeperPromptRunningSignal } from '@src/lib/zookeeper/zookeeperPromptState'
import {
  chatService,
  type ChatService,
} from '@src/lib/zookeeper/next/registry/contract'
import {
  homeComposerArea,
  zookeeperArea,
} from '@src/lib/zookeeper/next/registry/area'
import { RecentChats } from '@src/lib/zookeeper/next/registry/area'

import { quickPrompt } from '@src/lib/zookeeper/registry/quickPrompt'
export default factory({
  dependencies: {
    auth: observeService(authService),
    bindings: projectBindings,
    naming: projectNaming,
    collection: personalStorage,
    library: observe(homeProjectEntriesFacet),
    visibility: observeService(workspaceVisibilityService),
    tabs: observeService(workspaceTabsService),
    router: observeService(routerService),
  },
  create: ({
    auth,
    naming,
    bindings,
    collection,
    library,
    tabs,
    visibility,
    router,
  }) => {
    const scope = collection('zookeeper.conversations')
    const draftScope = collection('zookeeper.drafts')
    const current = signal<ChatService>()
    return {
      items: [
        provide(chatService, current),
        contribute(
          billableUsage,
          () => current.value?.directory.generating.value ?? false
        ),
        quickPrompt,
        fixError,
        chatBehavior,
        skillResources,
        replyContributions,
        contribute(launchFacet, () => promptLaunch),
        contribute(workspaceAreasFacet, () => homeComposerArea),
        contribute(workspaceAreasFacet, () => zookeeperArea),
        contribute(
          workspaceAreasFacet,
          () =>
            ({
              scope: 'global',
              id: 'zookeeper.recent',
              label: 'Chats',
              icon: 'chat',
              Component: RecentChats,
            }) as const
        ),
      ],
      start: () =>
        effect(() => {
          const personal = scope.value
          const privateDrafts = draftScope.value
          const projects = bindings.value
          if (!personal || !privateDrafts || !projects) return
          const store = drafts(privateDrafts.directory)
          const catalog = createConversationCatalog()
          const activity = promptActivity(personal.directory)
          const recent = recentChats(personal.directory)
          const problem = signal('')
          void recent.ready.catch(() => {
            problem.value = 'Could not load recent chats.'
          })
          const directory = chats(
            (opening) =>
              projects.bind(opening, {
                activity,
                store,
                recent,
                environment: personal.environment,
              }),
            (busy) => {
              zookeeperPromptRunningSignal.value = busy
            }
          )
          const visit = async (request: Destination) => {
            await store.loaded
            if (current.peek()?.directory !== directory)
              return Promise.reject(new Error('Account changed.'))
            // Switching threads in a visible project chat needs no route transition.
            const active = projects.current.peek()
            if (
              'id' in request &&
              active &&
              matchesChatProject(active.project.peek(), request.project) &&
              visibility.current.peek()?.isOpen('ttc')
            ) {
              const issue = directory.deliver(active, request)
              if (issue) return Promise.reject(issue)
              return
            }
            const navigation = router.current.peek()
            const workspace = tabs.current.peek()
            if (!navigation || !workspace)
              return Promise.reject(new Error('Workspace unavailable.'))
            const { href, state } = chatDestination(
              workspace,
              request.project,
              false
            )
            let problem: Error | undefined = new Error(
              'Navigation was cancelled.'
            )
            await navigation.navigate(href, {
              state: {
                ...state,
                revealArea: workspace.requestArea(href, 'ttc'),
              },
              onCommit() {
                if (current.peek()?.directory !== directory) return
                const opening = projects.current.peek()
                problem = directory.deliver(opening, request)
                if (
                  !problem &&
                  opening &&
                  'initialTitle' in request &&
                  request.initialTitle
                )
                  naming.allow(
                    opening,
                    request.initialTitle,
                    directory.get(opening)
                  )
              },
            })
            if (problem) return Promise.reject(problem)
          }
          current.value = {
            opening: projects.current,
            catalog,
            async loadCatalog() {
              const token = auth.current.peek()?.token.peek()
              if (!token || current.peek()?.directory !== directory) return
              const issue = await (catalog.initialPageSettled.peek() &&
              catalog.hasMore.peek()
                ? catalog.loadMore()
                : catalog.load(token))
              if (current.peek()?.directory === directory)
                problem.value = issue
                  ? 'Could not load chat summaries. Try again.'
                  : ''
            },
            drafts: store,
            directory,
            recent,
            visit,
            problem,
            async older() {
              const rows: Recent[] = []
              for (const entry of library.peek()) {
                if (current.peek()?.directory !== directory) break
                const path = entry.localProjectPath ?? entry.projectPath
                if (!path && !entry.readProjectSettings) continue
                const history = await readProjectConversationIds(
                  projects.storage,
                  path ?? '',
                  personal.environment,
                  entry.readProjectSettings
                ).catch(() => undefined)
                if (!history) continue
                const ref = entry.remoteProjectId
                  ? { kind: 'cloud' as const, id: entry.remoteProjectId }
                  : path
                    ? { kind: 'local' as const, path }
                    : undefined
                if (!ref) continue
                for (const id of history.ids)
                  rows.push({
                    project: ref,
                    id,
                    projectName: entry.title ?? entry.name,
                    title: (entry.title ?? entry.name) + ' · ' + id.slice(0, 8),
                    updated: entry.modified ?? 0,
                  })
              }
              return rows.sort((a, b) => b.updated - a.updated)
            },
          }
          return () => {
            current.value = undefined
            catalog.clear()
            directory.dispose()
            void store.dispose()
          }
        }),
    }
  },
})
