import type { ProjectShellInputs } from '@src/lib/projectSession/next/shellInputs'
import { zookeeperPaneButton } from '@src/lib/zookeeper/paneStyle'
import type { ModelExportTarget } from '@src/lib/kcl/modeling/modelExportActions'
import { ZookeeperPaneView } from '@src/lib/zookeeper/components/ZookeeperPaneView'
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
import {
  DockedHeaderActions,
  LayoutPanel,
  LayoutPanelHeader,
} from '@src/components/layout/Panel'
import { EditorView, useEditorBinding } from '@src/lib/editors/EditorView'
import type {
  EditorsService,
  EditorViewInstance,
} from '@src/lib/editors/registry/contract'
import { LayoutRootNode } from '@src/lib/layout/components'
import {
  defaultLayoutConfig,
  DefaultLayoutPaneID,
} from '@src/lib/layout/configs/default'
import {
  applyPaneOpenBehavior,
  createLayoutWithMetadata,
  getOpenPanes,
  togglePaneLayoutNode,
} from '@src/lib/layout/utils'
import {
  ActionType,
  AreaType,
  type AreaLibrary,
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
  const { binding: current } = useEditorBinding(
    editors,
    instance,
    modeId,
    'empty'
  )
  if (current?.type === 'error')
    return <p className="p-2">{current.error.message}</p>
  if (current?.type !== 'ready') return fallback
  return (
    <current.Component editor={instance.editor} instance={instance} active />
  )
}

export function ProjectLayout({
  active,
  panes,
  editors,
  settings,
  commands,
  files: Files,
  modelExportTarget,
}: {
  panes?: ProjectShellInputs['panes']['value']
  active?: EditorViewInstance
  editors: EditorsService
  settings: SettingsRegistryService
  commands: CommandSystemService
  modelExportTarget?: ModelExportTarget
  files: React.ComponentType<AreaTypeComponentProps & ProjectPaneContext>
}) {
  useSignals()
  useEffect(() => editors.attachDockedHost?.(), [editors])
  const values = settings.current.value
  const configs = values.layout.configs.currentSignal.value
  const paneOpenBehavior = values.layout.paneOpenBehavior.currentSignal.value
  const showDebugPanel = values.debug.showPanel.currentSignal.value
  const saved = configs[layoutName]?.layout ?? configs.default?.layout
  const layout = useMemo(
    () => applyPaneOpenBehavior(saved ?? defaultLayoutConfig, paneOpenBehavior),
    [saved, paneOpenBehavior]
  )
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
      toggle: (id: DefaultLayoutPaneID, shouldExpand?: boolean) =>
        set(
          togglePaneLayoutNode({
            rootLayout: structuredClone(layoutRef.current),
            targetNodeId: id,
            shouldExpand,
            paneOpenBehavior: paneBehaviorRef.current,
          })
        ),
    }
  }, [])
  useEffect(() => {
    if (reveal?.modeId !== 'editors.code' || reveal.id !== active?.id) return
    if (editors.consumeModeReveal?.(reveal))
      layoutActions.toggle(DefaultLayoutPaneID.Code, true)
  }, [reveal, active, editors, layoutActions])

  useEffect(
    () => panes?.attach({ toggle: layoutActions.toggle, showDebugPanel }),
    [panes, layoutActions, showDebugPanel]
  )

  const areaLibrary = useMemo<AreaLibrary>(() => {
    const dock = (
      mode: string,
      icon: NonNullable<AreaLibrary[string]['icon']>,
      closeWith?: DefaultLayoutPaneID
    ) => ({
      hide: () => false,
      Component: function DockedPane({
        layout,
        onClose,
      }: AreaTypeComponentProps) {
        const { active } = useContext(PaneContext)
        const [actions, setActions] = useState<HTMLSpanElement | null>(null)
        return (
          <LayoutPanel
            id={`${layout.id}-pane`}
            title={layout.label}
            className="border-none"
          >
            <LayoutPanelHeader
              id={layout.id}
              icon={icon}
              Menu={<span className="contents" ref={setActions} />}
              title={layout.label}
              onClose={onClose && (() => onClose(closeWith))}
            />
            <Suspense fallback={null}>
              {active && (
                <DockedHeaderActions.Provider value={actions}>
                  <DockedMode
                    editors={editors}
                    instance={active}
                    modeId={mode}
                  />
                </DockedHeaderActions.Provider>
              )}
            </Suspense>
          </LayoutPanel>
        )
      },
    })
    return {
      [AreaType.ModelingScene]: {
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
              <EditorView
                editors={editors}
                instance={active}
                modeId="kcl.modeling"
              />
            </Suspense>
          )
        },
      },
      [AreaType.Code]: dock('editors.code', 'code'),
      [AreaType.FeatureTree]: dock(
        'kcl.feature-tree',
        'model',
        DefaultLayoutPaneID.FeatureTree
      ),
      [AreaType.Bodies]: dock(
        'kcl.bodies',
        'model',
        DefaultLayoutPaneID.FeatureTree
      ),
      [AreaType.NamedViews]: dock('kcl.named-views', 'namedView'),
      [AreaType.Variables]: dock('kcl.variables', 'make-variable'),
      [AreaType.Logs]: dock('kcl.logs', 'logs'),
      [AreaType.Debug]: {
        ...dock('kcl.debug', 'bug'),
        hide: () => !showDebugPanel,
      },
      [AreaType.Files]: {
        hide: () => false,
        Component: function FilesArea(props) {
          return <Files {...props} {...useContext(PaneContext)} />
        },
      },
      [AreaType.Zookeeper]: {
        hide: () => false,
        cssClassOverrides: {
          button: zookeeperPaneButton,
        },
        Component: function ZookeeperArea(props) {
          return (
            <Suspense
              fallback={
                <ZookeeperPaneView {...props}>
                  <p role="status">Starting Zookeeper…</p>
                </ZookeeperPaneView>
              }
            >
              <ProjectZookeeperPane {...props} />
            </Suspense>
          )
        },
      },
    }
  }, [editors, showDebugPanel, Files])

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
      <LayoutRootNode
        layout={layout}
        paneShortcuts={panes?.shortcuts.value}
        getLayout={layoutActions.get}
        setLayout={layoutActions.set}
        layoutName={layoutName}
        areaLibrary={areaLibrary}
        actionLibrary={actionLibrary}
        showDebugPanel={showDebugPanel}
        paneOpenBehavior={paneOpenBehavior}
        notifications={[]}
        artifactGraph={new Map()}
      />
    </PaneContext.Provider>
  )
}
