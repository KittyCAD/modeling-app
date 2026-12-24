import { useSignals } from '@preact/signals-react/runtime'
import { useLayoutEffect } from 'react'
import type { Registry } from 'plankton'
import { globalScope } from '@src/lib/workspaces/registry/globalScope'
import { workspaceShellInputs } from '@src/lib/workspaces/registry/shellInputs'
import {
  workspaceController,
  type WorkspaceController,
} from '@src/lib/workspaces/registry/tabScopes'

export function globalWorkspaceFor(registry: Registry) {
  const inputs = workspaceShellInputs(registry)
  const create = workspaceController(inputs.scopes.value, globalScope)
  if (!create)
    // eslint-disable-next-line suggest-no-throw/suggest-no-throw -- A global route requires a global controller.
    throw new Error('Missing global workspace controller')
  return create(inputs)
}

/** Mount just the active canvas in tests that supply their own navigation host. */
export function GlobalWorkspace({
  controller,
}: {
  controller: WorkspaceController
}) {
  useSignals()
  useLayoutEffect(() => controller.connect(), [controller])
  return controller.read().content
}
