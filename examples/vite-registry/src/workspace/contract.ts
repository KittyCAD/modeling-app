import { authService, identityProviders } from '../auth/contract.ts'
import { recentsService } from '../recents/model.ts'
import { fileOperationsService, fileSystemService } from '../file-system/contract.ts'
import { fileWorkspaces, folderWorkspaces, resourceWorkspaces } from '../resource-workspaces/contract.ts'
import { codeEditorExtensions, editorBuffers, editorCapabilities, editorFormatters, editorLanguages } from '../editors/contract.ts'
import { commands } from '../commands/contract.ts'
import { areaTypes, scopeKinds } from '../layout/contract.ts'
import { keybindings } from '../keymap/keymap.ts'
import { settingsDefinitions } from '../settings/contract.ts'
import { contract, facet } from '../core/architecture.ts'
import type { ButtonVariant } from '../ui/button.ts'

interface OrderedItem {
  readonly id: string
  readonly label: string
  readonly order?: number
}

export interface HeaderItem extends OrderedItem {
  readonly appearance?: 'brand'
  readonly side?: 'start' | 'end'
  readonly action?: () => Promise<void> | void
  readonly disabled?: boolean
  readonly buttonVariant?: ButtonVariant
  readonly element?: HTMLElement
  readonly hidden?: boolean
}

export interface StatusItem extends OrderedItem {
  readonly appearance?: 'active'
  readonly hidden?: boolean
}

export interface WorkspaceLayout {
  readonly root: HTMLElement
  readonly header: HTMLElement
  readonly layoutHost: HTMLElement
  readonly status: HTMLElement
  readonly notice: HTMLElement
}

function ordered<Item extends OrderedItem>(items: readonly Item[]): readonly Item[] {
  const ids = new Set<string>()
  for (const item of items) {
    if (ids.has(item.id)) throw new Error(`Duplicate workspace item: ${item.id}`)
    ids.add(item.id)
  }
  return [...items].sort((left, right) => (left.order ?? 0) - (right.order ?? 0))
}

export const workspace = contract({
  commands,
  areaTypes,
  codeEditorExtensions,
  editorBuffers,
  editorCapabilities,
  editorFormatters,
  editorLanguages,
  scopeKinds,
  fileSystemService,
  fileOperationsService,
  fileWorkspaces,
  folderWorkspaces,
  resourceWorkspaces,
  authService,
  identityProviders,
  recentsService,
  keybindings,
  settings: settingsDefinitions,
  layout: facet((layouts: readonly WorkspaceLayout[]) => layouts.at(0)),
  header: facet(ordered<HeaderItem>),
  status: facet(ordered<StatusItem>),
})
