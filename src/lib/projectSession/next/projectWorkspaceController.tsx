import {
  ProjectHeaderSessionContext,
  projectHeaderControls,
} from '@src/lib/projectSession/next/headerContext'
import { computed, effect } from '@preact/signals-core'
import { Spinner } from '@src/components/Spinner'
import { createEditorSelection } from '@src/lib/editors/useEditorSelection'
import { modelingStatusBarItems } from '@src/lib/kcl/modeling/ModelingStatusBar'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { lazy, Suspense } from 'react'
import { createProjectWorkspace } from '@src/lib/workspaces/projectWorkspace'
import type { WorkspaceShellInputs } from '@src/lib/workspaces/registry/shellInputs'
import type { WorkspaceController } from '@src/lib/workspaces/registry/tabScopes'

// The project canvas imports application UI that needs the registry to be ready.
const ProjectView = lazy(async () => ({
  default: (await import('@src/lib/projectSession/next/ProjectView'))
    .ProjectView,
}))

function LoadingProject() {
  return (
    <div
      role="status"
      className="flex flex-1 items-center justify-center gap-2"
    >
      <Spinner aria-hidden="true" className="h-5 w-5" />
      <span>Loading Design Studio...</span>
    </div>
  )
}

export function projectWorkspaceController(
  inputs: WorkspaceShellInputs,
  session: OpenProjectSession | undefined
): WorkspaceController {
  const project = session && createProjectWorkspace(inputs, session)
  const standaloneEditors = computed(() =>
    session && !project?.selection.value.tabs ? inputs.editors.value : undefined
  )
  const standalone = computed(() => {
    const editors = standaloneEditors.value
    return editors && createEditorSelection(editors, session)
  })
  const activeView = computed(() => {
    const selected = project?.selection.value
    return selected?.tabs ? selected.view : standalone.value?.active.value
  })
  const model = computed(() => {
    const active = activeView.value
    return active && inputs.modelingContexts.value?.value.get(active)
  })
  const hasValidModel = computed(() => {
    const runtime = model.value?.session.resource.value?.runtime
    return (
      !!runtime?.ast.value?.body.length &&
      !runtime.failed.value &&
      !runtime.executing.value
    )
  })
  return {
    connect() {
      const stop = project?.connect()
      const disconnect = effect(() => standalone.value?.connect())
      return () => {
        disconnect()
        stop?.()
      }
    },
    read() {
      const selected = project?.selection.value
      const active = activeView.value
      const modeling = modelingStatusBarItems(model.value, 'project')
      // A preview can display a file without granting project editing actions.
      const controls =
        session && selected?.workspace?.projectCommands !== 'hidden'
          ? { session, activeEditor: active?.editor, hasValidModel }
          : undefined
      return {
        header: {
          capability: controls
            ? {
                key: projectHeaderControls,
                provide: (item) => (
                  <ProjectHeaderSessionContext.Provider value={controls}>
                    {item}
                  </ProjectHeaderSessionContext.Provider>
                ),
              }
            : undefined,
          selection: selected,
          workspace:
            selected?.tabId && selected.arrangement
              ? {
                  tabId: selected.tabId,
                  arrangement: selected.arrangement,
                  areas: inputs.areas.value,
                  companions: inputs.companions.value,
                  opening: session,
                  editor: active?.editor,
                }
              : undefined,
          scopes: session ? ['project'] : [],
          trailing:
            session && !session.project.value.metadata.readWriteAccess
              ? [{ id: 'read-only', element: 'text', label: 'View-only' }]
              : [],
          start: modeling.start,
          end: modeling.end,
        },
        content:
          session && selected ? (
            <Suspense fallback={<LoadingProject />}>
              <ProjectView
                inputs={inputs}
                session={session}
                selected={selected}
                active={active}
              />
            </Suspense>
          ) : selected?.navigationProblem ? (
            <p role="status">{selected.navigationProblem}</p>
          ) : (
            <LoadingProject />
          ),
      }
    },
  }
}
