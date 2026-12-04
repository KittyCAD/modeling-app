import { batch } from '@preact/signals-core'
import { editorViewForTarget } from '@src/lib/editors/focus'
import type { Command } from '@src/lib/commandTypes'
import type { EditorsService } from '@src/lib/editors/registry/contract'
import { loadProjectEditor } from '@src/lib/editors/loadProjectEditor'
import fsZds from '@src/lib/fs-zds'
import { isErr } from '@src/lib/trap'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { ProjectSessionService } from '@src/lib/projectSession/next/contract'
import {
  GLOBAL_COMMAND_SCOPES,
  provideCommand,
  provideCommandScope,
} from '@src/registry/contracts/commands'
import { provideKeymapItem } from '@src/registry/contracts/keymap'

export const NEW_EDITOR_COMMAND = {
  id: 'zds.editors.new',
  name: 'new-editor',
  groupId: 'editors',
} as const

export const OPEN_EDITOR_COMMAND = {
  id: 'zds.editors.open',
  name: 'open-editor',
  groupId: 'editors',
} as const

/** Load a file before publishing a ready-to-use editor; execution stays separate. */
export function createOpenEditorCommand(
  editors: EditorsService,
  getProjectSession: () => ProjectSessionService | undefined,
  getFileOperations: () => Pick<FileOperationsRegistryService, 'readFile'>
): Command {
  const options = () => {
    const session = getProjectSession()
    const project = session?.currentProject.value
    if (!session || !project) return []
    return session
      .listFiles()
      .map((file) => ({
        name: fsZds.relative(project.contents.path, file.path),
        value: file.path,
      }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }
  return {
    ...OPEN_EDITOR_COMMAND,
    displayName: 'Open editor',
    description: 'Load a file from the current project into an editor.',
    icon: 'code',
    scopes: GLOBAL_COMMAND_SCOPES,
    needsReview: false,
    args: {
      src: {
        displayName: 'Source',
        description: 'Choose a file from the current project.',
        inputType: 'options',
        options,
        required: true,
      },
    },
    onSubmit: async (data?: { src?: unknown }) => {
      if (typeof data?.src !== 'string' || !data.src.trim()) {
        return new Error('An editor source is required')
      }
      const editor = await loadProjectEditor(
        data.src,
        editors,
        getProjectSession,
        getFileOperations,
        { reuseExisting: true }
      )
      if (editor instanceof Error) return editor
      const view = editors.createView(editor)
      return isErr(view) ? view : editor
    },
  }
}

export const OPEN_EDITOR_VIEWS_SCOPE = 'editors.views-open'

export function editorCloseCommands(editors: EditorsService) {
  const currentView = () => {
    const views = editors.views.value
    return (
      editorViewForTarget(views, document.activeElement) ??
      views.find(
        (view) => view.element.value?.dataset.editorViewActive === 'true'
      )
    )
  }
  const actions = [
    {
      id: 'zds.editors.close-view',
      label: 'Close editor view',
      description: 'Close the current editor tab.',
      keystrokes: ['mod+w'],
      get disabled() {
        return !currentView()
      },
      run: () => {
        const view = currentView()
        if (view) return editors.closeView(view.id)
      },
    },
    {
      id: 'zds.editors.close-all-views',
      label: 'Close all editor views',
      description: 'Close all open editor tabs.',
      keystrokes: ['mod+k', 'w'],
      disabled: false,
      run: () =>
        batch(() => {
          for (const view of editors.views.peek()) {
            const result = editors.closeView(view.id)
            if (isErr(result)) return result
          }
        }),
    },
  ]

  return [
    provideCommandScope({
      id: OPEN_EDITOR_VIEWS_SCOPE,
      displayName: 'Editor views open',
      priority: 800,
      userEditable: false,
    }),
    ...actions.flatMap((action) => [
      provideCommand({
        id: action.id,
        name: action.id,
        groupId: 'editors',
        displayName: action.label,
        description: action.description,
        scopes: [OPEN_EDITOR_VIEWS_SCOPE],
        needsReview: false,
        get disabled() {
          return action.disabled
        },
        onSubmit: action.run,
      }),
      provideKeymapItem({
        id: action.id,
        title: action.label,
        source: 'Editors',
        command: action.id,
        when: [OPEN_EDITOR_VIEWS_SCOPE],
        keystrokes: action.keystrokes,
      }),
    ]),
  ]
}
