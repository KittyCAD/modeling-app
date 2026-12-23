import { ArrangeBarProvider } from '@src/lib/workspaces/ArrangeBarTarget'
import { useLayoutEffect, useMemo, type ReactNode } from 'react'
import { computed } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { Spinner } from '@src/components/Spinner'
import type { AppHeaderItem } from '@src/lib/appHeader/registry/contract'
import { AppHeader } from '@src/lib/appHeader/AppHeader'
import { useEditorSelection } from '@src/lib/editors/useEditorSelection'
import { modelingStatusBarItems } from '@src/lib/kcl/modeling/ModelingStatusBar'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { ProjectHeaderSessionContext } from '@src/lib/projectSession/next/headerContext'
import { ProjectView } from '@src/lib/projectSession/next/ProjectView'
import type { WorkspaceShellInputs } from '@src/lib/workspaces/registry/shellInputs'
import { filterStatusBarItemsForScopes } from '@src/lib/statusBar/registry/contract'
import { ScopeLabel } from '@src/lib/statusBar/StatusBar'
import { WorkspaceStatusBar } from '@src/lib/statusBar/WorkspaceStatusBar'
import { GlobalWorkspace } from '@src/lib/workspaces/GlobalWorkspaceView'
import type { createGlobalWorkspace } from '@src/lib/workspaces/globalWorkspace'
import { createProjectWorkspace } from '@src/lib/workspaces/projectWorkspace'
import { selectedResource } from '@src/lib/workspaces/tabs'
import { WorkspaceSelectionContext } from '@src/lib/workspaces/WorkspacePicker'

type Destination =
  | { global: ReturnType<typeof createGlobalWorkspace>; session?: never }
  | { global?: never; session: OpenProjectSession | undefined }

/** Both rows and the canvas follow the same tab. A locked Area owns only its local view. */
export function WorkspaceShell({
  inputs,
  global,
  session,
  children,
}: Destination & {
  inputs: WorkspaceShellInputs
  children?: ReactNode
}) {
  useSignals()
  const project = useMemo(
    () => session && createProjectWorkspace(inputs, session),
    [inputs, session]
  )
  useLayoutEffect(() => project?.connect(), [project])
  const selected = project?.selection.value
  const screen = global?.screen.value
  const resource = global && selectedResource(global.tabs.value)
  const selection = screen?.kind === 'workspace' ? screen.selection : selected
  const tabId = screen?.kind === 'workspace' ? screen.tabId : selected?.tabId
  const standalone = useEditorSelection(
    session && !selected?.tabs ? inputs.editors.value : undefined,
    session
  )
  const active = selected?.tabs ? selected.view : standalone.active.value
  // A preview can display a file without granting project editing actions.
  const controls =
    selected?.workspace?.projectCommands === 'hidden' ? undefined : session
  const header = useMemo(() => {
    const available = (item: AppHeaderItem) =>
      !item.requiresProject || !!controls
    return {
      start: computed(() => inputs.header.start.value.filter(available)),
      end: computed(() => inputs.header.end.value.filter(available)),
    }
  }, [inputs.header, controls])
  const model = active && inputs.modelingContexts.value?.value.get(active)
  const hasValidModel = useMemo(
    () =>
      computed(() => {
        const runtime = model?.session.resource.value?.runtime
        return (
          !!runtime?.ast.value?.body.length &&
          !runtime.failed.value &&
          !runtime.executing.value
        )
      }),
    [model]
  )
  const modeling = modelingStatusBarItems(model, 'project')
  const scopes = session ? ['project'] : selection ? ['global'] : []
  const workspace =
    tabId && selection?.arrangement
      ? {
          tabId,
          arrangement: selection.arrangement,
          areas: inputs.areas.value,
          companions: inputs.companions.value,
          opening: session,
          active,
          editor: active?.editor,
        }
      : undefined
  return (
    <ArrangeBarProvider>
      <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-default text-default">
        <ProjectHeaderSessionContext.Provider
          value={
            controls
              ? {
                  session: controls,
                  activeEditor: active?.editor,
                  hasValidModel,
                }
              : undefined
          }
        >
          <WorkspaceSelectionContext.Provider value={selection}>
            <AppHeader items={header} appearance="project-shell" />
            <WorkspaceStatusBar
              headerItems={header.end.value}
              workspace={workspace}
              globalItems={[
                ...(global && selection
                  ? [
                      {
                        id: 'global-context',
                        arrangement: {
                          label: resource?.label ?? 'Global',
                          icon: 'globe' as const,
                        },
                        component: () => (
                          <ScopeLabel resource={resource?.label} />
                        ),
                      },
                    ]
                  : []),
                ...filterStatusBarItemsForScopes(
                  inputs.globalStatusItems.value,
                  scopes
                ),
                ...modeling.start,
              ]}
              localItems={[
                ...(session && !session.project.value.metadata.readWriteAccess
                  ? [
                      {
                        id: 'read-only',
                        element: 'text' as const,
                        label: 'View-only',
                      },
                    ]
                  : []),
                ...filterStatusBarItemsForScopes(
                  inputs.localStatusItems.value,
                  scopes
                ),
                ...modeling.end,
              ]}
            />
          </WorkspaceSelectionContext.Provider>
        </ProjectHeaderSessionContext.Provider>
        {children}
        {global ? (
          <GlobalWorkspace controller={global} />
        ) : session && selected ? (
          <ProjectView
            inputs={inputs}
            session={session}
            selected={selected}
            active={active}
          />
        ) : selected?.navigationProblem ? (
          <p role="status">{selected.navigationProblem}</p>
        ) : (
          <div
            role="status"
            className="flex flex-1 items-center justify-center gap-2"
          >
            <Spinner aria-hidden="true" className="h-5 w-5" />
            <span>Loading Design Studio...</span>
          </div>
        )}
      </div>
    </ArrangeBarProvider>
  )
}
