import { AreaMenuTarget } from '@src/lib/workspaces/AreaMenu'
import { codeErrors } from '@src/lib/editors/diagnostics'
import { EditorView as CodeMirror } from '@codemirror/view'
import { isPlaywright } from '@src/lib/isPlaywright'
import { playwrightLayoutConfig } from '@src/lib/layout/configs/playwright'
import type { ProjectShellInputs } from '@src/lib/projectSession/next/shellInputs'
import { zookeeperPaneButton } from '@src/lib/zookeeper/paneStyle'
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
import { EditorArea } from '@src/lib/editors/EditorArea'
import type {
  EditorsService,
  EditorAreaGroup,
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
  type ActionLibrary,
  AreaType,
  type AreaLibrary,
  type AreaTypeComponentProps,
  type Layout,
} from '@src/lib/layout/types'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'

const ProjectZookeeperPane = lazy(() =>
  import('@src/lib/zookeeper/components/ProjectZookeeper').then(
    ({ ProjectZookeeperPane }) => ({ default: ProjectZookeeperPane })
  )
)

const useTestLayout = isPlaywright()
const layoutName = useTestLayout ? 'test' : 'project-shell-default'

export interface ProjectPaneContext {
  active: EditorAreaGroup | undefined
}

const PaneContext = createContext<ProjectPaneContext & { codeOpen: boolean }>({
  active: undefined,
  codeOpen: false,
})

export function PaneLayout({
  active,
  panes,
  paneToolbars,
  editors,
  settings,
  actionLibrary,
  files: Files,
  projectLifetime,
}: {
  paneToolbars?: ProjectShellInputs['paneToolbars']['value']
  panes?: ProjectShellInputs['panes']['value']
  active?: EditorAreaGroup
  editors: EditorsService
  settings: SettingsRegistryService
  projectLifetime: AbortSignal
  actionLibrary: ActionLibrary
  files: React.ComponentType<ProjectPaneContext>
}) {
  useSignals()

  const values = settings.current.value
  const configs = values.layout.configs.currentSignal.value
  const paneOpenBehavior = values.layout.paneOpenBehavior.currentSignal.value
  const showDebugPanel = values.debug.showPanel.currentSignal.value
  const saved =
    configs[layoutName]?.layout ??
    (useTestLayout ? playwrightLayoutConfig : configs.default?.layout)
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
  const reveal = editors.areaToReveal.value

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
    if (reveal?.areaId !== 'editors.code' || reveal.id !== active?.id) return
    if (editors.consumeAreaReveal?.(reveal))
      layoutActions.toggle(DefaultLayoutPaneID.Code, true)
  }, [reveal, active, editors, layoutActions])

  useEffect(
    () =>
      panes?.attach({
        toggle: layoutActions.toggle,
        showDebugPanel,
        openPanes: getOpenPanes({ rootLayout: layout }),
      }),
    [panes, layoutActions, showDebugPanel, layout]
  )

  const areaLibrary = useMemo<AreaLibrary>(() => {
    const dock = (
      areaId: string,
      icon: NonNullable<AreaLibrary[string]['icon']>,
      options: {
        closeWith?: DefaultLayoutPaneID
        header?: 'primary' | 'nested'
      } = {}
    ) => ({
      hide: () => false,
      Component: function DockedPane({
        layout,
        onClose,
      }: AreaTypeComponentProps) {
        const { active } = useContext(PaneContext)
        useSignals()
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
              Menu={
                <>
                  <span className="contents" ref={setActions} />
                </>
              }
              title={layout.label}
              className={
                options.header === 'primary' ? 'min-h-[37px]' : undefined
              }
              onClose={
                options.header !== 'nested' && onClose
                  ? () => onClose(options.closeWith)
                  : undefined
              }
            />
            <Suspense fallback={null}>
              {active && (
                <AreaMenuTarget.Provider value={actions}>
                  <EditorArea
                    workspaceRole="primary"
                    editors={editors}
                    instance={active}
                    areaId={areaId}
                    primary={false}
                    presentationLifetime={projectLifetime}
                  />
                </AreaMenuTarget.Provider>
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
          const areas = editors.areaState(active).value.available
          if (codeOpen && areas.every(({ id }) => id === 'editors.code'))
            return null
          return (
            <Suspense fallback={null}>
              <EditorArea
                workspaceRole="primary"
                editors={editors}
                instance={active}
                presentationLifetime={projectLifetime}
                areaId={
                  areas.some((area) => area.id === 'kcl.modeling')
                    ? 'kcl.modeling'
                    : undefined
                }
              />
            </Suspense>
          )
        },
      },
      [AreaType.Code]: {
        ...dock('editors.code', 'code', {
          header: 'primary',
        }),
        useNotifications() {
          useSignals()
          const { active } = useContext(PaneContext)
          const view = active?.codeView.value
          if (!view) return
          const errors = codeErrors(view).value
          return {
            value: errors.length,
            onClick(event) {
              event.preventDefault()
              event.stopPropagation()
              layoutActions.toggle(DefaultLayoutPaneID.Code, true)
              const first = errors[0]
              if (!first) return
              view.dispatch({
                effects: CodeMirror.scrollIntoView(first.from, { y: 'center' }),
              })
            },
          }
        },
      },
      [AreaType.FeatureTree]: dock('kcl.feature-tree', 'model', {
        header: 'primary',
        closeWith: DefaultLayoutPaneID.FeatureTree,
      }),
      [AreaType.Bodies]: dock('kcl.bodies', 'model', { header: 'nested' }),
      [AreaType.NamedViews]: dock('kcl.named-views', 'namedView'),
      [AreaType.Variables]: {
        ...dock('kcl.variables', 'make-variable'),
        hide: () => !showDebugPanel,
      },
      [AreaType.Logs]: {
        ...dock('kcl.logs', 'logs'),
        hide: () => !showDebugPanel,
      },
      [AreaType.Debug]: {
        ...dock('kcl.debug', 'bug'),
        hide: () => !showDebugPanel,
      },
      [AreaType.Files]: {
        hide: () => false,
        Component: function FilesArea(props) {
          return (
            <PaneFrame {...props} icon="folder">
              <Files {...useContext(PaneContext)} />
            </PaneFrame>
          )
        },
      },
      [AreaType.Zookeeper]: {
        hide: () => false,
        cssClassOverrides: { button: zookeeperPaneButton },
        Component: function ZookeeperArea(props) {
          return (
            <PaneFrame {...props} icon="sparkles">
              <Suspense fallback={<p role="status">Starting Zookeeper…</p>}>
                <ProjectZookeeperPane />
              </Suspense>
            </PaneFrame>
          )
        },
      },
    }
  }, [projectLifetime, editors, showDebugPanel, Files, layoutActions])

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
        paneToolbars={paneToolbars}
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

function PaneFrame({
  layout,
  onClose,
  icon,
  children,
}: AreaTypeComponentProps & {
  icon: 'folder' | 'sparkles'
  children: React.ReactNode
}) {
  const [target, setTarget] = useState<HTMLSpanElement | null>(null)
  return (
    <LayoutPanel
      id={layout.id + '-pane'}
      title={layout.label}
      className="border-none"
    >
      <LayoutPanelHeader
        id={layout.id}
        title={layout.label}
        icon={icon}
        onClose={onClose}
        Menu={<span className="contents" ref={setTarget} />}
      />
      <AreaMenuTarget.Provider value={target}>
        {children}
      </AreaMenuTarget.Provider>
    </LayoutPanel>
  )
}
