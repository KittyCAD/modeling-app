import { observeService } from '@src/registry/inputs'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { homePreview } from '@src/lib/projectSession/registry/homePreview'
import { effect, untracked } from '@preact/signals-core'
import { contribute, factory } from 'plankton'
import type { Command } from '@src/lib/commandTypes'
import { createSessionImportCommand } from '@src/lib/projectSession/next/menuActions'
import { exportProjectArchive } from '@src/lib/projectSession/next/exportArchive'
import { observations as projectsInput } from '@src/lib/projectSession/next/contract'
import { observations as editorsInput } from '@src/lib/editors/registry/contract'
import { observations as filesInput } from '@src/registry/contracts/fileOperations'
import { observations as wasmInput } from '@src/registry/contracts/wasm'
import {
  commandsFacet,
  observations as commandsInput,
  provideCommandScope,
} from '@src/registry/contracts/commands'
import { provideKeymapItem } from '@src/registry/contracts/keymap'
import { EXPORT_PROJECT_ARCHIVE_LABEL } from '@src/lib/constants'

export const PROJECT_IMPORT_COMMAND = {
  id: 'project-session.import',
  name: 'import',
  groupId: 'project-session',
} as const
export const PROJECT_ARCHIVE_COMMAND = {
  id: 'project-session.archive',
  name: 'archive',
  groupId: 'project-session',
} as const
const PROJECT_MENU_SCOPE = 'project-session.actions'

/** These commands capture the selected session when offered to the palette, not after submission. */
export const projectMenuCommands = factory({
  dependencies: {
    tabs: observeService(workspaceTabsService),
    homePreview,
    projectsInput,
    editorsInput,
    filesInput,
    wasmInput,
    commandsInput,
  },
  create: ({
    tabs,
    homePreview,
    projectsInput,
    editorsInput,
    filesInput,
    wasmInput,
    commandsInput,
  }) => ({
    items: [
      provideCommandScope({
        id: PROJECT_MENU_SCOPE,
        displayName: 'Project session actions',
        priority: 1100,
        userEditable: false,
      }),
      provideKeymapItem({
        id: 'project-session.import',
        command: PROJECT_IMPORT_COMMAND.id,
        keystrokes: ['mod+alt+l'],
        title: 'Add file to project',
        source: 'Project',
        when: [PROJECT_MENU_SCOPE],
      }),
      provideKeymapItem({
        id: 'project-session.archive',
        command: PROJECT_ARCHIVE_COMMAND.id,
        keystrokes: ['mod+shift+s'],
        title: EXPORT_PROJECT_ARCHIVE_LABEL,
        source: 'Project',
        when: [PROJECT_MENU_SCOPE],
      }),
      ...(['import', 'archive'] as const).map((action) =>
        contribute(commandsFacet, (): Command => {
          const projects = projectsInput.projectSessionService.current.value
          const session = projects?.currentSession.value
          const identity =
            action === 'import'
              ? PROJECT_IMPORT_COMMAND
              : PROJECT_ARCHIVE_COMMAND
          if (!session || !projects)
            return {
              ...identity,
              scopes: [PROJECT_MENU_SCOPE],
              needsReview: false,
              disabled: true,
              hideFromSearch: true,
              onSubmit: () => new Error('No project is open.'),
            }
          const files = filesInput.fileOperationsService.required()
          const editors = editorsInput.editorsService.required()
          if (action === 'import')
            return {
              ...createSessionImportCommand(session, {
                homePreview,
                projects,
                files,
                destination: () => tabs.current.peek()?.selection.peek(),
                operations: filesInput.projectOperationsService.required(),
              }),
              ...identity,
              scopes: [PROJECT_MENU_SCOPE],
            }
          return {
            ...identity,
            displayName: EXPORT_PROJECT_ARCHIVE_LABEL,
            description: 'Save the entire project as a ZIP archive.',
            icon: 'exportFolder',
            scopes: [PROJECT_MENU_SCOPE],
            needsReview: false,
            onSubmit: () => {
              const wasm = wasmInput.wasmPromiseFacet.value
              if (!wasm)
                return new Error('Missing WASM promise registry value.')
              return exportProjectArchive(session, editors, files, wasm)
            },
          }
        })
      ),
    ],
    start: () =>
      effect(() => {
        const scopes = commandsInput.commandScopeService.current.value
        const session =
          projectsInput.projectSessionService.current.value?.currentSession
            .value
        if (!scopes || !session) return
        untracked(() => scopes.applyScope(PROJECT_MENU_SCOPE))
        return () => untracked(() => scopes.removeScope(PROJECT_MENU_SCOPE))
      }),
  }),
})
