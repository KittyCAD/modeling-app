import { CodeHeaderMenu } from '@src/lib/projectSession/next/CodeHeaderMenu'
import { FeatureTreeMenu } from '@src/lib/kcl/featureTree/FeatureTreeMenu'
import {
  pendingFileOpen,
  filePreview,
} from '@src/lib/projectSession/next/pendingFileOpen'
import { codeErrors } from '@src/lib/editors/diagnostics'
import { EditorView as CodeMirror } from '@codemirror/view'
import { isPlaywright } from '@src/lib/isPlaywright'
import { playwrightLayoutConfig } from '@src/lib/layout/configs/playwright'
import type { ProjectShellInputs } from '@src/lib/projectSession/next/shellInputs'
import { zookeeperPaneButton } from '@src/lib/zookeeper/paneStyle'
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
  paneToolbars,
  editors,
  settings,
  actionLibrary,
  files: Files,
  projectLifetime,
}: {
  paneToolbars?: ProjectShellInputs['paneToolbars']['value']
  panes?: ProjectShellInputs['panes']['value']
  active?: EditorViewInstance
  editors: EditorsService
  settings: SettingsRegistryService
  projectLifetime: AbortSignal
  actionLibrary: ActionLibrary
  files: React.ComponentType<AreaTypeComponentProps & ProjectPaneContext>
}) {
  useSignals()
  useEffect(() => editors.attachDockedHost?.(), [editors])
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
      mode: string,
      icon: NonNullable<AreaLibrary[string]['icon']>,
      options: {
        closeWith?: DefaultLayoutPaneID
        header?: 'primary' | 'nested'
        Menu?: typeof CodeHeaderMenu
      } = {}
    ) => ({
      hide: () => false,
      Component: function DockedPane({
        layout,
        onClose,
      }: AreaTypeComponentProps) {
        const { active } = useContext(PaneContext)
        useSignals()
        const loading =
          mode === 'editors.code' && !!pendingFileOpen(projectLifetime).value
        const candidate =
          mode === 'editors.code'
            ? filePreview(projectLifetime).value
            : undefined
        const preview =
          candidate && candidate.owner === active?.id ? candidate : undefined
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
                  {options.Menu && active && !loading && !preview?.message && (
                    <options.Menu
                      editor={active.editor}
                      view={active.codeView.value}
                    />
                  )}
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
            {loading && (
              <div role="status" aria-label="Loading file">
                Loading file…
              </div>
            )}
            {preview && (
              <div className="flex flex-col items-start gap-2 p-3 text-sm">
                {preview.message && <p>{preview.message}</p>}
                {preview.openAnyway && (
                  <button
                    type="button"
                    className="action-button"
                    onClick={preview.openAnyway}
                  >
                    Open anyway
                  </button>
                )}
                {preview.importFile && (
                  <button
                    type="button"
                    className="action-button"
                    onClick={preview.importFile}
                  >
                    Import in current file
                  </button>
                )}
              </div>
            )}
            <div className="contents" inert={loading}>
              <Suspense fallback={null}>
                {active && !preview?.message && (
                  <DockedHeaderActions.Provider value={actions}>
                    <DockedMode
                      editors={editors}
                      instance={active}
                      modeId={mode}
                    />
                  </DockedHeaderActions.Provider>
                )}
              </Suspense>
            </div>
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
                presentationLifetime={projectLifetime}
              />
            </Suspense>
          )
        },
      },
      [AreaType.Code]: {
        ...dock('editors.code', 'code', {
          header: 'primary',
          Menu: CodeHeaderMenu,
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
        Menu: FeatureTreeMenu,
      }),
      [AreaType.Bodies]: dock('kcl.bodies', 'model', { header: 'nested' }),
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
