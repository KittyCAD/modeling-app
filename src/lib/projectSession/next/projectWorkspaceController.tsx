import {
  ProjectHeaderSessionContext,
  projectHeaderControls,
} from '@src/lib/projectSession/next/headerContext'
import { computed, effect } from '@preact/signals-core'
import { Spinner } from '@src/components/Spinner'
import { CustomIcon } from '@src/components/CustomIcon'
import { AQUARIUM_VERSION } from '@src/lib/constants'
import { openExternalBrowserIfDesktop } from '@src/lib/openWindow'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import type { Project } from '@src/lib/projectSession/next/types'
import { statusBarTextClasses } from '@src/lib/statusBar/statusBarStyles'
import type { StatusBarItemType } from '@src/lib/statusBar/statusBarTypes'
import { createEditorSelection } from '@src/lib/editors/useEditorSelection'
import { modelingStatusBarItems } from '@src/lib/kcl/modeling/ModelingStatusBar'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { Suspense } from 'react'
import { projectViewForOpening } from '@src/lib/projectSession/next/projectViewLoader'
import { createProjectWorkspace } from '@src/lib/workspaces/projectWorkspace'
import type { WorkspaceShellInputs } from '@src/lib/workspaces/registry/shellInputs'
import type { WorkspaceController } from '@src/lib/workspaces/registry/tabScopes'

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

function versionBadge({ version }: Project, inputs: WorkspaceShellInputs) {
  if (!version) return null
  const label = `@${version.label}`
  const badge = 'ml-1 rounded px-1.5 py-0.5 text-[11px] leading-4'
  const plain = <span className={`${badge} status-slate`}>{label}</span>
  if (version.origin.type !== 'cloud') return plain

  const action =
    'cursor-pointer hover:underline underline-offset-2 focus-visible:outline focus-visible:outline-primary'
  if (version.versionId === AQUARIUM_VERSION) {
    return (
      <a
        className={`${badge} status-mint ${action}`}
        href={withSiteBaseURL(
          `/aquarium/${encodeURIComponent(version.origin.projectId)}`
        )}
        target="_blank"
        rel="noopener noreferrer"
        onClick={openExternalBrowserIfDesktop()}
        title="Open on Aquarium"
      >
        {label}
      </a>
    )
  }

  const history = inputs.areas.value.find(
    (area) => area.id === 'versionControl.history'
  )
  const visibility = inputs.visibility.value
  if (!history || !visibility?.active.value) return plain
  return (
    <button
      type="button"
      className={`${badge} status-slate ${action} m-0 border-0`}
      onClick={() => visibility.setOpen(history, true)}
      title="Show version history"
    >
      {label}
    </button>
  )
}

function viewOnlyStatus(
  project: Project,
  inputs: WorkspaceShellInputs
): StatusBarItemType {
  const badge = versionBadge(project, inputs)
  return {
    id: 'read-only',
    arrangement: { label: 'View-only', icon: 'lockClosed' },
    component: () => (
      <span className={`${statusBarTextClasses} text-default`}>
        <CustomIcon name="lockClosed" className="size-5" aria-hidden />
        <span>View-only</span>
        {badge}
      </span>
    ),
  }
}

export function projectWorkspaceController(
  inputs: WorkspaceShellInputs,
  session: OpenProjectSession | undefined
): WorkspaceController {
  const ProjectView = projectViewForOpening()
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
      const current = session?.project.value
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
                  active,
                  editor: active?.editor,
                }
              : undefined,
          scopes: session ? ['project'] : [],
          trailing:
            current && !current.metadata.readWriteAccess
              ? [viewOnlyStatus(current, inputs)]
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
