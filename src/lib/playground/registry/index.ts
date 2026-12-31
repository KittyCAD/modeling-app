import { computed, effect } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { authService } from '@src/lib/auth/registry/contract'
import { billingService } from '@src/lib/billing/registry/contract'
import { editorsService } from '@src/lib/editors/registry/contract'
import { kclGeometryService } from '@src/lib/kcl/registry/contract'
import { routerService } from '@src/lib/navigation/registry/contract'
import {
  kclPrompt,
  operations,
  type PlaygroundBridge,
  type ZooAgent,
  type ZooConnection,
} from '@src/lib/playground/bridge'
import { isChatToggle, isGameKey } from '@src/lib/playground/lookControls'
import { workshopProjects } from '@src/lib/playground/registry/workshop'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { projectOrigin } from '@src/lib/projectSession/next/types'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { reportRejection } from '@src/lib/trap'
import {
  type Layout,
  type LayoutLeaf,
  leaves,
} from '@src/lib/workspaces/layout'
import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
import { area, designLayout } from '@src/lib/workspaces/presets'
import { openNewTab } from '@src/lib/workspaces/tabTransition'
import { projectWorkspaceHref } from '@src/lib/workspaces/tabs'
import {
  type AreaContribution,
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { zookeeperQuickPromptService } from '@src/lib/zookeeper/registry/contract'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { keymapEventOwnersFacet } from '@src/registry/contracts/keymap'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { observe, observeService } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'
import { createElement, lazy, useMemo, useRef } from 'react'

const Playground = lazy(() => import('@src/lib/playground/Playground'))

// The Area picker swaps a single placement. Keep Design's rails available
// when the player switches that placement back to Modeling.
function playLayout(
  center = area('playground', 'project'),
  chat?: LayoutLeaf
): Layout {
  function adapt(node: Layout): Layout {
    if (node.kind === 'split')
      return { ...node, children: node.children.map(adapt) }
    if (node.areaId === 'viewer') return center
    if (node.areaId === 'ttc' && chat) return chat
    return { ...node, collapsed: true }
  }
  return adapt(designLayout('project'))
}

function upgradePlayLayout(root: Layout, version: number) {
  if (version !== 2) return
  // Only the original two placements. Preserve custom splits and sizes.
  if (
    root.kind !== 'split' ||
    root.id !== 'playground-workspace' ||
    root.direction !== 'horizontal' ||
    root.frames ||
    root.children.length !== 2 ||
    root.sizes[0] !== 72 ||
    root.sizes[1] !== 28
  )
    return root
  const [center, chat] = root.children
  if (
    center.kind !== 'area' ||
    center.id !== 'playground' ||
    chat.kind !== 'area' ||
    chat.id !== 'ttc' ||
    chat.areaId !== 'ttc'
  )
    return root
  return playLayout(center, chat)
}

const integration = factory({
  dependencies: {
    auth: observeService(authService),
    billing: observeService(billingService),
    files: observeService(fileOperationsService),
    editors: observeService(editorsService),
    save: observeService(editorSaveService),
    geometry: observeService(kclGeometryService),
    wasm: observe(wasmPromiseFacet),
    projects: observeService(projectSessionService),
    router: observeService(routerService),
    tabs: observeService(workspaceTabsService),
    prompts: observeService(zookeeperQuickPromptService),
  },
  create({
    auth,
    billing,
    files,
    editors,
    save,
    geometry,
    wasm,
    projects,
    router,
    tabs,
    prompts,
  }) {
    let workshopReturn:
      | { projectId: string; tab: string; station?: string }
      | undefined
    let disposed = false
    const lifetime = new AbortController()
    const user = computed(() => auth.current.value?.user.value?.id)
    const organization = computed(
      () => auth.current.value?.organization.current.value?.id
    )
    const account = computed<ZooAgent | undefined>(() => {
      const session = auth.current.value
      const usage = billing.current.value
      if (!session?.isLoggedIn.value || !usage) return
      const token = session.token.value
      if (!token || !user.value) return
      // Invalidate a selection when the organization changes under the same login.
      void organization.value
      const agent: ZooAgent = {
        current: () => !disposed && account.peek() === agent,
        async run(request, projectId, files, signal, report) {
          const changed = new AbortController()
          const stop = effect(() => {
            if (account.value !== agent) changed.abort()
          })
          try {
            const { zooTurn } = await import('@src/lib/playground/zooTurn')
            return await zooTurn(
              usage,
              token,
              request,
              projectId,
              files,
              AbortSignal.any([signal, lifetime.signal, changed.signal]),
              report
            )
          } finally {
            stop()
          }
        },
      }
      return agent
    })
    function openBilling() {
      void tabs
        .required()
        .openGlobal('account', 'account.billing')
        .catch(reportRejection)
    }
    const worldArea: AreaContribution = {
      id: 'playground',
      icon: 'play',
      label: 'Play',
      scope: 'project',
      Component: function PlaygroundArea({ opening }) {
        useSignals()
        const host = useRef<HTMLDivElement>(null)
        const project = opening.project.value
        const origin = projectOrigin(project)
        const local =
          origin.type === 'local' &&
          !project.version &&
          project.metadata.readWriteAccess &&
          window.electron?.playgroundCodex
            ? origin.path
            : undefined
        const projectId = JSON.stringify([
          origin.type,
          origin.type === 'cloud' ? origin.projectId : origin.path,
          project.version?.versionId,
          !!local,
        ])
        const zoo: ZooConnection | undefined = local
          ? { agent: account.value, openBilling }
          : undefined
        const bridge = useMemo<PlaygroundBridge>(() => {
          let attachment: { tabId?: string } | undefined

          function isCurrent() {
            if (
              disposed ||
              !attachment ||
              !host.current?.isConnected ||
              opening.signal.aborted ||
              !opening.project.peek().metadata.readWriteAccess
            ) {
              return false
            }
            const store = tabs.current.peek()
            const active = store?.selection.peek()
            if (
              !store ||
              !active ||
              active.tabId !== attachment.tabId ||
              active.tabId !== store.activeId.peek()
            ) {
              return false
            }
            const tab = store.items
              .peek()
              .find((item) => item.id === active.tabId)
            return (
              tab?.scope === 'project' &&
              tab.opening === opening &&
              leaves(active.arrangement.get()).filter(
                (item) => item.areaId === 'playground' && !item.collapsed
              ).length === 1
            )
          }

          return {
            projectId,
            projectRoot: local,
            attach(_, returnToWorkshop) {
              const owner = { tabId: tabs.current.peek()?.activeId.peek() }
              attachment = owner
              if (
                owner.tabId &&
                workshopReturn?.projectId === projectId &&
                workshopReturn.tab === owner.tabId &&
                isCurrent()
              ) {
                const { station } = workshopReturn
                workshopReturn = undefined
                returnToWorkshop?.(station)
              }
              return () => {
                if (attachment === owner) {
                  attachment = undefined
                }
              }
            },
            isCurrent,
            openExample: local
              ? async (example) => {
                  const store = tabs.current.peek()
                  const navigation = router.current.peek()
                  const active = () =>
                    isCurrent() &&
                    tabs.current.peek() === store &&
                    router.current.peek() === navigation
                  if (
                    !store ||
                    !navigation?.isReady.peek() ||
                    !window.electron ||
                    !active()
                  ) {
                    return new Error(
                      'Return to the original Play tab to open an example.'
                    )
                  }
                  const result = await window.electron.playgroundCodex({
                    type: 'project',
                    projectRoot: local,
                    request: { type: 'createExample', example },
                  })
                  if (!result.ok) return new Error(result.error)
                  if (result.type !== 'example')
                    return new Error('Could not create this example.')
                  const href = projectWorkspaceHref(
                    {
                      scope: 'project',
                      project: { kind: 'local', path: result.path },
                      projectOnly: true,
                    },
                    'playground'
                  )
                  let opened = false
                  if (active()) {
                    await openNewTab(
                      store,
                      (to, options) => {
                        if (!active()) return
                        return navigation.navigate(to, {
                          ...options,
                          onCommit() {
                            opened = true
                          },
                        })
                      },
                      href,
                      { newWorkspaceTab: 'independent' }
                    )
                  }
                  if (!opened)
                    return new Error(
                      `Open the new project from ${result.path}.`
                    )
                }
              : undefined,
            async requestKcl(task, request) {
              if (
                !Object.hasOwn(operations, task) ||
                typeof request !== 'string' ||
                !request.trim()
              ) {
                return 'Choose a KCL generation, import or export request.'
              }
              if (!isCurrent()) {
                return 'Return to the original writable Playground project and try again.'
              }
              const chat = prompts.current.peek()?.forProject(opening)
              if (!chat) {
                return 'Connect Zookeeper in this project, then try again.'
              }
              // The project chat checks its account, active file, drafts and pending work.
              const error = chat.ask(kclPrompt(task, request))
              return (
                error?.message ??
                'Sent to Zoo’s Zookeeper. Follow progress in the project chat.'
              )
            },
          }
        }, [opening, local, projectId])
        const workshop = useMemo(() => {
          if (!local) return
          return workshopProjects({
            root: local,
            isCurrent: () =>
              !!bridge.isCurrent?.() &&
              projects.current.peek()?.currentSession.peek() === opening,
            storage: files.current,
            rendering: {
              editors: editors.current,
              save: save.current,
              geometry: geometry.current,
              wasm,
              signedIn: () => !!auth.current.value?.token.value,
            },
            tabs: tabs.current,
            router: router.current,
            onOpen(tab, station) {
              // Selecting the new Design tab unmounts the Play area.
              workshopReturn = { projectId, tab, station }
            },
          })
        }, [local, opening, bridge, projectId])
        return createElement(
          'div',
          {
            className:
              'relative h-full w-full min-w-0 min-h-0 flex-1 overflow-hidden',
            ref: host,
          },
          createElement(Playground, {
            key: projectId,
            bridge,
            workshop,
            zoo,
            studio: !!local,
            title: project.metadata.title,
          })
        )
      },
    }
    return {
      items: [contribute(workspaceAreasFacet, () => worldArea)],
      dispose() {
        disposed = true
        lifetime.abort()
      },
    }
  },
})

export default createZdsPlugin({
  id: 'playground',
  title: 'Play',
  description: 'Design and playtest games with Zookeeper in your project.',
  items: [
    integration,
    contribute(keymapEventOwnersFacet, () => ({
      id: 'playground.controls',
      scope: 'playground.focused',
      owns: (event: KeyboardEvent) => {
        const target = event.target
        if (
          target instanceof HTMLTextAreaElement &&
          target.hasAttribute('data-playground-chat')
        )
          return isChatToggle(event)
        if (!(target instanceof HTMLCanvasElement)) return false
        const looking = target.dataset.playgroundLooking
        return (
          looking !== undefined &&
          (isGameKey(event) ||
            isChatToggle(event) ||
            (looking === 'true' && event.key === 'Escape'))
        )
      },
    })),
    contribute(
      workspaceDefinitionsFacet,
      (): WorkspaceCandidate => ({
        priority: -1,
        workspace: {
          id: 'playground',
          label: 'Play',
          defaultScope: 'project',
          defaultVersion: 3,
          layout: playLayout(),
          upgradeLayout: upgradePlayLayout,
        },
      })
    ),
  ],
})
