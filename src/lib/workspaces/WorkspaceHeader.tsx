import type { ContextType } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import type { HeaderCapability } from '@src/lib/appHeader/registry/contract'
import { AppHeader } from '@src/lib/appHeader/AppHeader'
import type { WorkspaceShellInputs } from '@src/lib/workspaces/registry/shellInputs'
import { filterStatusBarItemsForScopes } from '@src/lib/statusBar/registry/contract'
import type { StatusBarItemType } from '@src/lib/statusBar/statusBarTypes'
import { WorkspaceStatusBar } from '@src/lib/statusBar/WorkspaceStatusBar'
import type { StatusContext } from '@src/lib/workspaces/WorkspaceStatus'
import { WorkspaceSelectionContext } from '@src/lib/workspaces/WorkspacePicker'

export type WorkspaceHeaderState = {
  selection?: ContextType<typeof WorkspaceSelectionContext>
  capability?: HeaderCapability
  workspace?: StatusContext
  scopes: string[]
  leading?: StatusBarItemType[]
  trailing?: StatusBarItemType[]
  start?: StatusBarItemType[]
  end?: StatusBarItemType[]
}

/** Keep both rows mounted as the active controller changes. */
export function WorkspaceHeader({
  inputs,
  state,
}: {
  inputs: WorkspaceShellInputs
  state: WorkspaceHeaderState
}) {
  useSignals()
  const { selection, scopes, capability, workspace } = state
  return (
    <WorkspaceSelectionContext.Provider value={selection}>
      <AppHeader
        items={inputs.header}
        appearance="workspace"
        capability={capability}
      />
      <WorkspaceStatusBar
        headerItems={inputs.header.end.value}
        capability={capability}
        workspace={workspace}
        globalItems={[
          ...(state.leading ?? []),
          ...filterStatusBarItemsForScopes(
            inputs.globalStatusItems.value,
            scopes
          ),
          ...(state.start ?? []),
        ]}
        localItems={[
          ...(state.trailing ?? []),
          ...filterStatusBarItemsForScopes(
            inputs.localStatusItems.value,
            scopes
          ),
          ...(state.end ?? []),
        ]}
      />
    </WorkspaceSelectionContext.Provider>
  )
}
