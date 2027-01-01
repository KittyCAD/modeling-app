import { deferOperation } from '@src/lib/commands/operation'
import { projectCommandsHidden } from '@src/lib/workspaces/registry/projectCommands'
import { areaGroupForTarget } from '@src/lib/editors/focus'
import { factory, contribute, provide } from 'plankton'
import { observations as savingObservations } from '@src/lib/save/registry/contract'
import { observations as editorsObservations } from '@src/lib/editors/registry/contract'
import { useSignals } from '@preact/signals-react/runtime'
import { createElement } from 'react'
import { createEditorSave } from '@src/lib/save/save'
import { editorSaveService } from '@src/lib/save/registry/contract'
import {
  editorCapabilityFacet,
  editorNamingService,
  editorTabIndicatorsFacet,
  type Editor,
} from '@src/lib/editors/registry/contract'
import autosaveExtension from '@src/lib/save/autosave/registry'
import persistToFilesExtension from '@src/lib/save/persistToFiles/registry'
import {
  GLOBAL_COMMAND_SCOPES,
  EDITOR_FOCUSED_COMMAND_SCOPE,
  provideCommand,
} from '@src/registry/contracts/commands'
import { provideKeymapItem } from '@src/registry/contracts/keymap'

import { createEditorNaming } from '@src/lib/save/naming'
import { observations as projectObservations } from '@src/lib/projectSession/next/contract'
import { observations as fileObservations } from '@src/registry/contracts/fileOperations'

export const SAVE_EDITOR_COMMAND = {
  id: 'zds.editors.save',
  name: 'save-editor',
  groupId: 'editors',
} as const

export const RENAME_EDITOR_COMMAND = {
  id: 'zds.editors.rename',
  name: 'rename-editor',
  groupId: 'editors',
} as const

/** Assemble saving, focused keyboard behavior, and its optional tab decoration. */
const extension = factory({
  key: 'save',
  dependencies: {
    projectCommandsHidden,
    saving: savingObservations,
    editors: editorsObservations,
    project: projectObservations,
    files: fileObservations,
  },
  create: ({
    projectCommandsHidden,
    saving: savingInputs,
    editors: editorsInputs,
    project,
    files,
  }) => {
    const saving = createEditorSave(
      () => savingInputs.editorOnSaveFacet.value,
      (editor) => naming.request(editor)
    )
    const naming = createEditorNaming(
      () => project.projectSessionService.current.value,
      () => editorsInputs.editorsService.current.value,
      () => files.fileOperationsService.current.value,
      saving.service,
      saving.focus,
      {
        defaultExtension: (editor, viewId) => {
          const editors = editorsInputs.editorsService.current.value
          const instance = editors?.areaGroups
            .peek()
            .find((view) => view.id === viewId && view.editor === editor)
          const selected =
            instance && editors?.areaState(instance).peek().selected
          if (selected?.defaultExtension) return selected.defaultExtension
          if (typeof selected?.matches === 'string' && selected.matches !== '*')
            return selected.matches
          const language = editorsInputs.editorLanguagesFacet.value.find(
            ({ id }) => id === editor.classification.peek()?.languageId
          )
          return typeof language?.matches === 'string' &&
            language.matches !== '*'
            ? language.matches
            : '.kcl'
        },
      }
    )
    const editorForEvent = (event: Event) =>
      areaGroupForTarget(
        editorsInputs.editorsService.current.value?.areaGroups.peek() ?? [],
        event.composedPath()[0] ?? event.target
      )?.editor
    const onFocus = (event: FocusEvent) => {
      const editor = editorForEvent(event)
      if (editor) saving.focus(editor)
    }
    const currentEditor = () => {
      const focused = areaGroupForTarget(
        editorsInputs.editorsService.current.value?.areaGroups.peek() ?? [],
        document.activeElement
      )?.editor
      // A focused pin is an explicit target. A remembered focus can be stale.
      if (focused) return focused
      const candidate = saving.service.lastFocusedEditor.peek()
      const owner =
        candidate &&
        editorsInputs.editorsService.current.value?.openingFor(candidate)
      if (
        owner &&
        owner !==
          project.projectSessionService.current.value?.currentSession.peek()
      )
        return
      return candidate
    }
    function UnsavedIndicator({ editor }: { editor: Editor }) {
      useSignals()
      if (!saving.service.state(editor).value.dirty) return null
      return createElement('span', {
        role: 'img',
        'aria-label': 'Unsaved changes',
        title: 'Unsaved changes',
        className: 'inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-primary',
      })
    }
    return {
      start: () => {
        window.addEventListener('focusin', onFocus)
        return () => {
          window.removeEventListener('focusin', onFocus)
        }
      },
      items: [
        provide(editorSaveService, saving.service),
        provide(editorNamingService, naming.service),
        contribute(editorCapabilityFacet, () => ({
          id: 'editors.save',
          matches: '*' as const,
          setup: saving.setup,
        })),
        contribute(editorTabIndicatorsFacet, () => ({
          id: 'editors.unsaved',
          component: UnsavedIndicator,
        })),
        provideKeymapItem({
          id: SAVE_EDITOR_COMMAND.id,
          title: 'Save editor',
          source: 'Save',
          command: SAVE_EDITOR_COMMAND.id,
          keystrokes: ['mod+s'],
          when: [EDITOR_FOCUSED_COMMAND_SCOPE],
        }),
        provideKeymapItem({
          id: RENAME_EDITOR_COMMAND.id,
          title: 'Rename editor',
          source: 'Save',
          command: RENAME_EDITOR_COMMAND.id,
          keystrokes: ['f2'],
        }),
        provideCommand({
          ...RENAME_EDITOR_COMMAND,
          get disabled() {
            return projectCommandsHidden.value
          },
          hideFromSearch: true,
          displayName: 'Rename editor',
          description: 'Rename the last focused editor.',
          scopes: GLOBAL_COMMAND_SCOPES,
          needsReview: false,
          operation: deferOperation(() => {
            if (projectCommandsHidden.peek())
              return new Error('Project is read-only')
            const editor = currentEditor()
            const visible =
              editorsInputs.editorsService.current.value?.areaGroups
                .peek()
                .some(
                  (view) =>
                    view.editor === editor &&
                    (view.element.peek()?.isConnected ||
                      view.codeView.peek()?.dom.isConnected)
                )
            if (!editor || !visible || document.activeElement === document.body)
              return new Error('Focus an editor to rename it')
            return naming.service.rename(editor)
          }),
        }),
        provideCommand({
          ...SAVE_EDITOR_COMMAND,
          get disabled() {
            return projectCommandsHidden.value
          },
          hideFromSearch: true,
          displayName: 'Save editor',
          description: 'Save the last focused editor.',
          scopes: GLOBAL_COMMAND_SCOPES,
          needsReview: false,
          operation: deferOperation(async () => {
            if (projectCommandsHidden.peek())
              return new Error('Project is read-only')
            const editor = currentEditor()
            if (!editor) return new Error('Focus an editor to save it')
            const result = await saving.service.save(editor)
            return result
          }),
        }),
      ],
      dispose: () => {
        naming.dispose()
        saving.dispose()
      },
    }
  },
})

/** The semantic save extension can be installed with any persistence strategy. */
export const saveExtension = extension

/** The app's default bundle installs file persistence as a separate contribution. */
export default [saveExtension, persistToFilesExtension, autosaveExtension]
