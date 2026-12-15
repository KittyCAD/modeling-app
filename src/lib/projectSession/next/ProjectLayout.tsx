import { builtInAreas } from '@src/lib/workspaces/registry/areas'
import type {
  AreaContribution,
  AreaFactories,
} from '@src/lib/workspaces/registry/contract'
import type { useWorkspace } from '@src/lib/workspaces/useWorkspace'
import { createArrangement } from '@src/lib/workspaces/layout'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { ModelExportTarget } from '@src/lib/kcl/modeling/modelExportActions'
import { ZookeeperPaneFrame } from '@src/lib/zookeeper/components/ZookeeperPaneFrame'
import { useSignals } from '@preact/signals-react/runtime'
import {
  createContext,
  useContext,
  Suspense,
  lazy,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import { EditorView } from '@src/lib/editors/EditorView'
import type {
  EditorsService,
  EditorViewInstance,
} from '@src/lib/editors/registry/contract'
import { WorkspaceHost } from '@src/lib/workspaces/WorkspaceHost'
import {
  defaultLayoutConfig,
  DefaultLayoutPaneID,
} from '@src/lib/layout/configs/default'
import {
  createLayoutWithMetadata,
  getOpenPanes,
  togglePaneLayoutNode,
} from '@src/lib/layout/utils'
import {
  ActionType,
  type Action,
  type AreaTypeComponentProps,
  type Layout,
} from '@src/lib/layout/types'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import type { CommandSystemService } from '@src/registry/contracts/commands'
import { selectCommand } from '@src/lib/commandUtils'
import {
  PROJECT_ARCHIVE_COMMAND,
  PROJECT_IMPORT_COMMAND,
} from '@src/lib/projectSession/registry/menuCommands'
import { isDesktop } from '@src/lib/isDesktop'
import { SceneConnectionPolicyContext } from '@src/lib/kcl/modeling/SceneConnectionPolicyContext'
import { createSceneConnectionHandoff } from '@src/lib/kcl/scene/connectionHandoff'

const ProjectZookeeperPane = lazy(() =>
  import('@src/lib/zookeeper/components/ProjectZookeeper').then(
    ({ ProjectZookeeperPane }) => ({ default: ProjectZookeeperPane })
  )
)

const layoutName = 'project-shell-default'

export interface ProjectPaneContext {
  active: EditorViewInstance | undefined
}

const PaneContext = createContext<ProjectPaneContext & { codeOpen: boolean }>({
  active: undefined,
  codeOpen: false,
})

export function DockedMode({
  editors,
  instance,
  modeId,
  fallback = null,
}: {
  editors: EditorsService
  instance: EditorViewInstance
  modeId: string
  fallback?: React.ReactNode
}) {
  useSignals()
  const binding = useMemo(
    () => editors.observeBinding?.(instance, modeId),
    [editors, instance, modeId]
  )
  const view = editors.viewState(instance).value
  useEffect(() => {
    editors.bindMode?.(instance, modeId)
  }, [editors, instance, modeId])
  const current =
    binding?.value ?? (view.selected?.id === modeId ? view.binding : undefined)
  if (current?.type === 'error')
    return <p className="p-2">{current.error.message}</p>
  if (current?.type !== 'ready') return fallback
  return (
    <current.Component editor={instance.editor} instance={instance} active />
  )
}

export function useActiveProjectView(
  editors: EditorsService,
  opening: OpenProjectSession
) {
  useSignals()
  const views = editors.viewsForProject(opening)
  const [activeId, setActiveId] = useState<symbol | undefined>(
    () => views.at(-1)?.id
  )
  const previous = useRef(views)
  const active = views.find(({ id }) => id === activeId) ?? views.at(-1)
  useEffect(() => {
    const added = views.findLast((view) => !previous.current.includes(view))
    previous.current = views
    if (added) setActiveId(added.id)
    else if (!views.some(({ id }) => id === activeId))
      setActiveId(views.at(-1)?.id)
  }, [views, activeId])

  const reveal = editors.viewToReveal.value
  useEffect(() => {
    if (reveal) setActiveId(reveal.id)
  }, [reveal])
  return active
}

export function ProjectLayout({
  opening,
  areas,
  controls,
  selected,
  active,
  editors,
  settings,
  commands,
  files: Files,
  modelExportTarget,
  projectLifetime,
}: {
  opening?: OpenProjectSession
  areas?: readonly AreaContribution[]
  controls: readonly { pane: string; actions: Action[] }[]
  selected?: ReturnType<typeof useWorkspace>
  active?: EditorViewInstance
  editors: EditorsService
  settings: SettingsRegistryService
  commands: CommandSystemService
  modelExportTarget?: ModelExportTarget
  projectLifetime: AbortSignal
  files: React.ComponentType<AreaTypeComponentProps & ProjectPaneContext>
}) {
  useSignals()
  const connectionPolicy = useMemo(
    () => createSceneConnectionHandoff(projectLifetime),
    [projectLifetime]
  )
  useEffect(() => editors.attachDockedHost?.(), [editors])
  const values = settings.current.value
  const configs = values.layout.configs.currentSignal.value
  const paneOpenBehavior = values.layout.paneOpenBehavior.currentSignal.value
  const showDebugPanel = values.debug.showPanel.currentSignal.value
  const saved = configs[layoutName]?.layout ?? configs.default?.layout
  const workspace = selected?.workspace
  const arrangement =
    workspace && selected?.tabId
      ? selected.tabs?.arrangement(selected.tabId, workspace.id, () =>
          createArrangement(
            workspace,
            workspace.id === 'modeling' ? saved : undefined,
            undefined,
            areas
          )
        )
      : undefined
  const [, redraw] = useState(0)
  const layout =
    arrangement?.get() ?? workspace?.layout ?? saved ?? defaultLayoutConfig
  const layoutRef = useRef(layout)
  layoutRef.current = layout
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const paneBehaviorRef = useRef(paneOpenBehavior)
  paneBehaviorRef.current = paneOpenBehavior
  const reveal = editors.viewToReveal.value

  const layoutActions = useMemo(() => {
    const set = (next: Layout) => {
      layoutRef.current = next
      if (arrangement) {
        arrangement.set(next)
        redraw((n) => n + 1)
        return
      }
      const current = settingsRef.current
      current.actor.send({
        type: 'set.layout.configs',
        data: {
          level: 'user',
          value: {
            ...current.current.peek().layout.configs.current,
            [layoutName]: createLayoutWithMetadata(next),
          },
        },
      })
    }
    return {
      set,
      get: () => layoutRef.current,
      openPane: (id: DefaultLayoutPaneID) =>
        set(
          togglePaneLayoutNode({
            rootLayout: structuredClone(layoutRef.current),
            targetNodeId: id,
            shouldExpand: true,
            paneOpenBehavior: paneBehaviorRef.current,
          })
        ),
    }
  }, [arrangement])
  useEffect(() => {
    if (reveal?.modeId === 'editors.code')
      layoutActions.openPane(DefaultLayoutPaneID.Code)
  }, [reveal, layoutActions])

  const factories = useMemo<AreaFactories>(() => {
    const dock: NonNullable<AreaFactories['editor']> = ({
      mode,
      icon,
      shortcut,
      closeWith,
    }) => ({
      hide: () => mode === 'kcl.debug' && !showDebugPanel,
      shortcut,
      Component: function DockedPane({
        layout,
        onClose,
      }: AreaTypeComponentProps) {
        const { active } = useContext(PaneContext)
        return (
          <LayoutPanel
            id={`${layout.id}-pane`}
            title={layout.label}
            className="border-none"
          >
            <LayoutPanelHeader
              id={layout.id}
              icon={icon}
              title={layout.label}
              onClose={onClose && (() => onClose(closeWith))}
            />
            <Suspense fallback={null}>
              {active && (
                <DockedMode editors={editors} instance={active} modeId={mode} />
              )}
            </Suspense>
          </LayoutPanel>
        )
      },
    })
    return {
      editor: dock,
      surfaces: {
        modeling: {
          hide: () => false,
          Component: function ModelingPane() {
            useSignals()
            const { active, codeOpen } = useContext(PaneContext)
            if (!active) return null
            const modes = editors.viewState(active).value.available
            if (codeOpen && modes.every(({ id }) => id === 'editors.code'))
              return null
            return (
              <Suspense fallback={null}>
                <SceneConnectionPolicyContext.Provider value={connectionPolicy}>
                  <EditorView
                    editors={editors}
                    instance={active}
                    modeId="kcl.modeling"
                  />
                </SceneConnectionPolicyContext.Provider>
              </Suspense>
            )
          },
        },
        files: {
          hide: () => false,
          shortcut: 'Shift + F',
          Component: function FilesArea(props) {
            return <Files {...props} {...useContext(PaneContext)} />
          },
        },
        ttc: {
          hide: () => false,
          shortcut: 'Ctrl + T',
          cssClassOverrides: {
            button:
              'bg-ml-green pressed:bg-transparent dark:!text-chalkboard-100 hover:dark:!text-inherit dark:pressed:!text-inherit',
          },
          Component: function ZookeeperArea(props) {
            return (
              <Suspense
                fallback={
                  <ZookeeperPaneFrame {...props}>
                    <p role="status">Starting Zookeeper…</p>
                  </ZookeeperPaneFrame>
                }
              >
                <ProjectZookeeperPane {...props} />
              </Suspense>
            )
          },
        },
      },
    }
  }, [connectionPolicy, editors, showDebugPanel, Files])

  const contexts = useMemo(
    () => ({
      global: { scope: 'global' as const },
      project: opening && { scope: 'project' as const, opening },
      file:
        opening && active
          ? {
              scope: 'file' as const,
              opening,
              editor: active.editor,
              instance: active,
              editors,
            }
          : undefined,
    }),
    [opening, active, editors]
  )
  const actionLibrary = useMemo(() => {
    const modelAction = (name: 'Export' | 'Make') => {
      return {
        execute: () => {
          const command = modelExportTarget?.prepare(name)
          if (!command) return
          commands.send({ type: 'Open' })
          commands.send({ type: 'Select command', data: { command } })
        },
        useDisabled: function useModelActionDisabled() {
          useSignals()
          return modelExportTarget
            ? modelExportTarget.disabledReason(name)
            : 'Awaiting a connected Modeling view'
        },
      }
    }
    return {
      [ActionType.AddFile]: {
        execute: () => selectCommand(commands.actor, PROJECT_IMPORT_COMMAND),
      },
      [ActionType.ExportProjectArchive]: {
        execute: () => selectCommand(commands.actor, PROJECT_ARCHIVE_COMMAND),
      },
      [ActionType.Export]: modelAction('Export'),
      [ActionType.Make]: {
        ...modelAction('Make'),
        useHidden: () =>
          !isDesktop() ||
          !settings.current.value.app.machineApi.currentSignal.value,
      },
      [ActionType.CommandBar]: {
        execute: () => commands.send({ type: 'Open' }),
      },
    }
  }, [commands, modelExportTarget, settings])

  return (
    <PaneContext.Provider
      value={{
        active,
        codeOpen: getOpenPanes({ rootLayout: layout }).includes(
          DefaultLayoutPaneID.Code
        ),
      }}
    >
      <WorkspaceHost
        contexts={contexts}
        areas={areas?.length ? areas : builtInAreas}
        controls={controls}
        layout={layout}
        getLayout={layoutActions.get}
        setLayout={layoutActions.set}
        layoutName={layoutName}
        factories={factories}
        actionLibrary={actionLibrary}
        showDebugPanel={showDebugPanel}
        paneOpenBehavior={paneOpenBehavior}
        notifications={[]}
        artifactGraph={new Map()}
      />
    </PaneContext.Provider>
  )
}
