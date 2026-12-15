import { SearchablePicker } from '@src/lib/searchablePicker/SearchablePicker'
import { reportRejection } from '@src/lib/trap'
import type { Workspace } from '@src/lib/workspaces/layout'
import { createContext } from 'react'

export const WorkspaceSelectionContext = createContext<
  | {
      workspace?: Workspace
      options: readonly Workspace[]
      select: (id: string) => void | Promise<void>
    }
  | undefined
>(undefined)

export function WorkspacePicker({
  options,
  workspace,
  select,
}: {
  options: readonly Workspace[]
  workspace: Workspace
  select: (id: string) => void | Promise<void>
}) {
  return (
    <SearchablePicker
      label="Workspace"
      buttonLabel="Show workspaces"
      value={workspace.id}
      options={options}
      onChange={(id) => void Promise.resolve(select(id)).catch(reportRejection)}
    />
  )
}
