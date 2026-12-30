import type { ModulePath } from '@rust/kcl-lib/bindings/ModulePath'
import type { ResolvedNamedView } from '@rust/kcl-lib/bindings/ResolvedNamedView'
import type { ExecState } from '@src/lang/wasm'
import type { InteractionInputs } from '@src/lib/kcl/modeling/inputs'

export type ActivationTarget =
  | { kind: 'kclDefault' } // `kclDefault` is computed, so it carries no artifact.
  | { kind: 'declared'; view: ResolvedNamedView }

export type DeclaredViewIdentity = {
  name: string
  moduleKey: string | undefined
}

export type ActiveView = DeclaredViewIdentity | 'kclDefault'

export function moduleKeyOf(path: ModulePath | undefined): string | undefined {
  if (path === undefined) {
    return undefined
  }

  return path.type === 'Main' ? 'Main' : `${path.type}:${path.value}`
}

export function isSameView(
  left: ActiveView | null,
  right: ActiveView | null
): boolean {
  if (
    left === null ||
    right === null ||
    left === 'kclDefault' ||
    right === 'kclDefault'
  ) {
    return left === right
  }

  return left.name === right.name && left.moduleKey === right.moduleKey
}

export async function applyNamedViewVisibility(
  visibility: ResolvedNamedView['visibility'] | undefined,
  setObjectsHidden: InteractionInputs['engineCommandManager']['setObjectsHidden']
): Promise<void> {
  if (visibility === undefined) return
  await setObjectsHidden(new Map(Object.entries(visibility)))
}

/** Installs the effect that reapplies the active view after each execution. */
export function resolveActiveNamedView(
  active: DeclaredViewIdentity,
  execution: ExecState['namedViews']
): {
  batch: NonNullable<ExecState['namedViews']>['batch']
  view: ResolvedNamedView | undefined
} | null {
  if (execution === null) return null

  const { batch, filenames } = execution
  const view = batch.namedViews.find(
    ({ info }) =>
      info.name === active.name &&
      moduleKeyOf(info.modulePath) === active.moduleKey
  )
  // A resolution failure can leave the active view present without a usable result.
  if (
    view === undefined &&
    batch.failures.some((failure) => {
      const path = filenames[failure.moduleId]
      return (
        failure.name === active.name &&
        (path === undefined || moduleKeyOf(path) === active.moduleKey)
      )
    })
  ) {
    return null
  }

  return { batch, view }
}
