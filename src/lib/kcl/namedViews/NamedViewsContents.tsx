/* eslint-disable zds/prefer-theme-utilities -- Preserve the released pane colors while sharing its presentation with the editor view. */
import type { ArtifactCameraLook } from '@rust/kcl-lib/bindings/Artifact'
import type { ComponentProps, ReactNode } from 'react'
import { useRef } from 'react'

import { ActionButton } from '@src/components/ActionButton'
import { ContextMenu, ContextMenuItem } from '@src/components/ContextMenu'
import { CustomIcon } from '@src/components/CustomIcon'
import type { KclNamedView } from '@src/lang/std/kclNamedViews'
import { namedViewDisplayNames } from '@src/lang/std/kclNamedViews'
import { ROOT_MODULE_ID } from '@src/lang/wasm'
import type {
  ActivationTarget,
  ActiveView,
} from '@src/lib/kclNamedViewActivation'
import { isSameView, moduleKeyOf } from '@src/lib/kclNamedViewActivation'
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
  target: ActivationTarget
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

/**
 * Returns one row per view, `Default View` first.
 *
 * A display name two modules both declare is prefixed with the declaring
 * module, as `bracket::Front`. Unique names are left bare.
 */
export function viewRows(views: KclNamedView[]): ViewRow[] {
  const names = namedViewDisplayNames(views)

  const declared = views.map((view, index): ViewRow => {
    const name = view.artifact.name
    const { camera } = view.artifact
    const details = [
      cameraLookLabel(camera.look),
      camera.distance === null ? undefined : `${roundOff(camera.distance)}mm`,
      capitaliseFC(camera.projection),
    ]
      .filter(Boolean)
      .join(' ')

    return {
      key: view.artifact.id,
      label: names[index],
      details,
      identity: { name, moduleKey: moduleKeyOf(view.modulePath) },
      target: { kind: 'declared', view },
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
  views,
  active,
  activate,
  actionsDisabled,
  management,
}: {
  views: KclNamedView[]
  active: ActiveView | null
  activate: (target: ActivationTarget) => void
  actionsDisabled: boolean
  management?: NamedViewManagement
}) {
  const rows = viewRows(views)
  return (
    <section className="overflow-auto pb-8">
      <ul className="py-0.5" aria-label="Named views">
        {rows.map((row, index) => {
          const manageableView =
            management &&
            row.target.kind === 'declared' &&
            canManageNamedView(row.target.view)
              ? row.target.view
              : undefined
          const isActive = isSameView(row.identity, active)

          return (
            <NamedViewRow
              key={row.key}
              isActive={isActive}
              menuItems={
                manageableView
                  ? [
                      <ContextMenuItem
                        disabled={actionsDisabled || management?.busy}
                        onClick={() => management?.edit(manageableView)}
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
                disabled={actionsDisabled}
                onClick={() => {
                  activate(row.target)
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
                  management?.edit(manageableView)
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
              {row.target.kind === 'declared' &&
              !canManageNamedView(row.target.view) ? (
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
