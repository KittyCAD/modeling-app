/* eslint-disable zds/prefer-theme-utilities -- Preserve the released pane colors while sharing its presentation with the editor view. */
import type { ArtifactCameraLook } from '@rust/kcl-lib/bindings/Artifact'
import type { ResolvedNamedView } from '@rust/kcl-lib/bindings/ResolvedNamedView'
import type { ComponentProps, ReactNode } from 'react'
import { useRef } from 'react'

import { ActionButton } from '@src/components/ActionButton'
import { ContextMenu, ContextMenuItem } from '@src/components/ContextMenu'
import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'
import { filterArtifacts } from '@src/lang/std/artifactGraph'
import type { KclNamedView } from '@src/lang/std/kclNamedViews'
import { namedViewDisplayNames } from '@src/lang/std/kclNamedViews'
import type { ExecState } from '@src/lang/wasm'
import { ROOT_MODULE_ID } from '@src/lang/wasm'
import type {
  ActivationTarget,
  ActiveView,
} from '@src/lib/kcl/namedViews/activation'
import { isSameView, moduleKeyOf } from '@src/lib/kcl/namedViews/activation'
import { capitaliseFC, roundOff } from '@src/lib/utils'
import { getKclDefaultViewName } from '@src/lib/wasm_lib_wrapper'

export type ViewRow = {
  /** Unique per row, so React keys stay stable across executions. */
  key: string
  /** What the user reads. */
  label: string
  details?: string
  /** What `activeViewSignal` holds when this row is active. */
  identity: ActiveView
  target: ActivationTarget | null
  view?: KclNamedView
  editableView?: KclNamedView
  error?: string
}

export function canManageNamedView(view: KclNamedView): boolean {
  // One call inside a function can produce several views from the same source.
  return (
    view.moduleId === ROOT_MODULE_ID &&
    !view.artifact.codeRef.pathToNode.some(
      ([, type]) => type === 'FunctionExpression'
    )
  )
}

function cameraLookLabel(look: ArtifactCameraLook): string {
  switch (look.type) {
    case 'oriented':
      return capitaliseFC(look.orientation)
    case 'directed':
      return 'Directed'
  }
}

function viewFromArtifact(
  artifact: KclNamedView['artifact'],
  filenames: ExecState['filenames']
): KclNamedView {
  const moduleId = artifact.declaringModuleId
  return { artifact, moduleId, modulePath: filenames[moduleId] }
}

function viewIdentity(view: KclNamedView): ActiveView {
  return {
    name: view.artifact.name,
    moduleKey: moduleKeyOf(view.modulePath),
  }
}

function matchesNamedViewDeclaration(
  view: KclNamedView,
  candidate: KclNamedView
): boolean {
  if (view.artifact.name !== candidate.artifact.name) return false

  if (
    view.moduleId === ROOT_MODULE_ID &&
    candidate.moduleId === ROOT_MODULE_ID
  ) {
    return true
  }

  const moduleKey = moduleKeyOf(view.modulePath)
  return (
    moduleKey !== undefined && moduleKey === moduleKeyOf(candidate.modulePath)
  )
}

/** Returns Default View followed by the views produced by execution. */
export function viewRows(
  views: KclNamedView[],
  namedViewResolution: ExecState['namedViews'] = null
): ViewRow[] {
  const remaining = new Set(views)
  const entries: {
    view: KclNamedView
    editableView?: KclNamedView
    resolved?: ResolvedNamedView
    error?: string
    key: string
  }[] = []
  if (namedViewResolution) {
    const { batch, artifacts, filenames } = namedViewResolution
    const resolved = new Map(
      batch.namedViews.map((view) => [view.info.artifactId, view])
    )
    const failures = new Map(
      batch.failures.map((failure) => [failure.artifactId, failure.message])
    )

    for (const artifact of artifacts.values()) {
      const view = viewFromArtifact(artifact, filenames)
      // Source edits require an artifact from the graph used by the editor.
      const exactMatch = views.find(
        (candidate) => candidate.artifact === artifact
      )
      const editableView =
        exactMatch ??
        views.find(
          (candidate) =>
            remaining.has(candidate) &&
            matchesNamedViewDeclaration(view, candidate)
        )
      if (editableView) remaining.delete(editableView)
      entries.push({
        view,
        editableView,
        resolved: resolved.get(artifact.id),
        error: failures.get(artifact.id),
        key: artifact.id,
      })
    }
  }
  for (const view of remaining) {
    entries.push({
      view,
      editableView: view,
      key: namedViewResolution?.artifacts.has(view.artifact.id)
        ? `pending:${view.artifact.id}`
        : view.artifact.id,
    })
  }

  const names = namedViewDisplayNames(entries.map(({ view }) => view))
  const declared = entries.map((entry, index): ViewRow => {
    const { view, resolved, error, editableView, key } = entry
    const camera = resolved?.cameraIntent ?? view.artifact.camera
    const details = [
      cameraLookLabel(camera.look),
      camera.distance === null ? undefined : `${roundOff(camera.distance)}mm`,
      capitaliseFC(camera.projection),
    ]
      .filter(Boolean)
      .join(' ')

    return {
      key,
      label: names[index],
      details,
      identity: viewIdentity(view),
      target:
        resolved && error === undefined
          ? { kind: 'declared', view: resolved }
          : null,
      view,
      editableView,
      error,
    }
  })

  return [
    {
      key: 'kcl-default',
      label: getKclDefaultViewName(),
      identity: 'kclDefault',
      target: { kind: 'kclDefault' },
    },
    ...declared,
  ]
}

function NamedViewRow({
  children,
  isActive,
  menuItems,
}: {
  children: ReactNode
  isActive: boolean
  menuItems?: ComponentProps<typeof ContextMenu>['items']
}) {
  const menuRef = useRef<HTMLLIElement>(null)
  return (
    <li
      ref={menuRef}
      className="flex h-7 min-w-0 select-none items-center gap-1 px-1 text-sm hover:bg-chalkboard-10 focus-within:bg-chalkboard-20 dark:hover:bg-chalkboard-90 dark:focus-within:bg-chalkboard-80"
      data-testid="named-view-row"
      data-active={isActive}
    >
      {children}
      {menuItems && (
        <ContextMenu menuTargetElement={menuRef} items={menuItems} />
      )}
    </li>
  )
}

export interface NamedViewManagement {
  busy: boolean
  create: () => void
  edit: (view: KclNamedView) => void
  remove: (view: KclNamedView) => void
}

export function NamedViewCreate({
  management,
  disabled,
}: {
  management: NamedViewManagement
  disabled: boolean
}) {
  return (
    <ActionButton
      Element="button"
      aria-label="Create named view"
      title="Create named view"
      data-testid="named-view-create"
      disabled={disabled || management.busy}
      tabIndex={0}
      iconStart={{
        icon: 'plus',
        iconClassName: '!text-current',
        bgClassName: 'bg-transparent dark:bg-transparent',
      }}
      className="h-6 w-6 shrink-0 justify-center !p-0 !bg-transparent hover:text-primary border-transparent dark:!border-transparent hover:!border-primary dark:hover:!border-chalkboard-70 !outline-none disabled:opacity-40"
      onClick={management.create}
    />
  )
}

export function NamedViewsContents({
  inert,
  execState,
  active,
  activate,
  actionsDisabled,
  management,
  showModeling = () => true,
}: {
  showModeling?: () => boolean
  inert?: boolean
  execState: ExecState | undefined
  active: ActiveView | null
  activate: (target: ActivationTarget) => void
  actionsDisabled: boolean
  management?: NamedViewManagement
}) {
  const views = execState
    ? Array.from(
        filterArtifacts(
          { types: ['namedView'] },
          execState.artifactGraph
        ).values(),
        (artifact) => viewFromArtifact(artifact, execState.filenames)
      )
    : []
  const rows = viewRows(views, execState?.namedViews)
  const edit = (view: KclNamedView) => {
    if (showModeling()) management?.edit(view)
  }
  return (
    <section className="overflow-auto pb-8" inert={inert}>
      <ul className="py-0.5" aria-label="Named views">
        {rows.map((row, index) => {
          const manageableView =
            management &&
            row.editableView &&
            canManageNamedView(row.editableView)
              ? row.editableView
              : undefined
          const { target } = row
          const isActive = target !== null && isSameView(row.identity, active)

          return (
            <NamedViewRow
              key={row.key}
              isActive={isActive}
              menuItems={
                manageableView
                  ? [
                      <ContextMenuItem
                        disabled={actionsDisabled || management?.busy}
                        onClick={() => edit(manageableView)}
                      >
                        Edit
                      </ContextMenuItem>,
                      <ContextMenuItem
                        disabled={actionsDisabled || management?.busy}
                        onClick={() => management?.remove(manageableView)}
                      >
                        Remove
                      </ContextMenuItem>,
                    ]
                  : undefined
              }
            >
              <span
                data-testid="named-view-number"
                className="w-5 shrink-0 text-right text-xs tabular-nums text-chalkboard-60 dark:text-chalkboard-50"
              >
                {index + 1}
              </span>
              <button
                type="button"
                className="reset grid h-6 w-6 shrink-0 place-items-center border-none text-chalkboard-70 hover:text-primary focus-visible:ring-1 focus-visible:ring-primary disabled:cursor-default disabled:!bg-transparent disabled:opacity-50 dark:text-chalkboard-30"
                aria-label={
                  isActive ? `${row.label} is active` : `Apply ${row.label}`
                }
                aria-pressed={isActive}
                disabled={target === null || actionsDisabled}
                onClick={() => {
                  if (target !== null && showModeling()) activate(target)
                }}
              >
                <CustomIcon
                  name="viewFrame"
                  className="col-start-1 row-start-1 h-5 w-5"
                  aria-hidden
                />
                {isActive && (
                  <CustomIcon
                    name="eyeOpen"
                    className="col-start-1 row-start-1 h-4 w-4"
                    aria-hidden
                  />
                )}
              </button>
              <button
                type="button"
                className="reset flex min-w-0 flex-1 items-center gap-2 self-stretch border-none text-left !text-xs focus-visible:ring-1 focus-visible:ring-primary disabled:cursor-default disabled:!bg-transparent"
                aria-label={row.label}
                disabled={
                  !manageableView || actionsDisabled || management?.busy
                }
                onDoubleClick={(event) => {
                  if (!manageableView || actionsDisabled || management?.busy)
                    return
                  event.preventDefault()
                  edit(manageableView)
                }}
              >
                <span
                  data-testid="named-view-label"
                  className="min-w-0 truncate text-chalkboard-100 dark:text-chalkboard-10"
                >
                  {row.label}
                </span>
                {row.details && (
                  <>
                    <span
                      aria-hidden
                      className="h-3 shrink-0 border-l border-chalkboard-40 dark:border-chalkboard-60"
                    />
                    <span
                      data-testid="named-view-details"
                      className="min-w-0 flex-1 truncate text-chalkboard-60 dark:text-chalkboard-50"
                      title={row.details}
                    >
                      {row.details}
                    </span>
                  </>
                )}
              </button>
              {row.error !== undefined && (
                <button
                  type="button"
                  className="reset grid h-6 w-6 shrink-0 place-items-center border-none text-destroy-80 focus-visible:ring-1 focus-visible:ring-primary dark:text-destroy-40"
                  aria-label={row.error}
                >
                  <CustomIcon
                    name="triangleExclamation"
                    className="h-4 w-4"
                    aria-hidden
                  />
                  <Tooltip position="left">{row.error}</Tooltip>
                </button>
              )}
              {target === null && row.error === undefined && (
                <span className="shrink-0 text-xs text-chalkboard-60 dark:text-chalkboard-50">
                  Waiting for execution
                </span>
              )}
              {row.view && !canManageNamedView(row.view) ? (
                <CustomIcon
                  name="lockClosed"
                  className="mx-1 h-4 w-4 shrink-0 text-chalkboard-50"
                  aria-label="Named view is read only"
                />
              ) : null}
            </NamedViewRow>
          )
        })}
      </ul>
    </section>
  )
}
