import { projectHistoryObservation } from '@src/lib/projectSession/next/history'
import { inputs } from '@src/registry/inputs'
import { matchesEditor } from '@src/lib/editors/matching'
import { ReadOnlyIndicator } from '@src/lib/editors/ReadOnlyIndicator'
import type { EditorView as NativeEditorView } from '@codemirror/view'
import {
  computed,
  effect,
  untracked,
  type ReadonlySignal,
  type Signal,
  signal,
} from '@preact/signals-core'
import { CodeMirrorView } from '@src/lib/editors/CodeMirrorView'
import { watchEditorCapabilities } from '@src/lib/editors/capabilities'
import { createEditorClassification } from '@src/lib/editors/classification'
import { createCodeSurface } from '@src/lib/editors/codeSurface'
import {
  createOpenEditorCommand,
  editorCloseCommands,
  OPEN_EDITOR_VIEWS_SCOPE,
  NEW_EDITOR_COMMAND,
} from '@src/lib/editors/commands'
import { createEditorContextBoundary } from '@src/lib/editors/contextBoundary'
import { defaultEditorExtensions } from '@src/lib/editors/defaults'
import { createEditorDocument } from '@src/lib/editors/document'
import {
  createEditorHistory,
  type HistoryCommand,
} from '@src/lib/editors/history'
import { createEditorCleanup } from '@src/lib/editors/lifecycle'
import { createEditorModes } from '@src/lib/editors/modes'
import {
  observations as editorsObservations,
  codeEditorsExtensionFacet,
  type Editor,
  type EditorsService,
  type EditorViewInstance,
  type EditorViewState,
  editorsService,
  editorViewsFacet,
  editorTabIndicatorsFacet,
} from '@src/lib/editors/registry/contract'
import { defineEditorView } from '@src/lib/editors/views'
import { observations as nextProjectSessionObservations } from '@src/lib/projectSession/next/contract'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import { isErr } from '@src/lib/trap'
import {
  GLOBAL_COMMAND_SCOPES,
  observations as commandsObservations,
  provideCommand,
} from '@src/registry/contracts/commands'
import { observations as fileOperationsObservations } from '@src/registry/contracts/fileOperations'
import { keymapEventOwnersFacet } from '@src/registry/contracts/keymap'
import {
  factory as defineFactory,
  contribute,
  type InputOf,
  provide,
  type Factory,
} from 'plankton'
import { createElement } from 'react'

/** All resources for an editor share one owner, including while contributed code initializes it. */
interface EditorRecord {
  historyCommand: HistoryCommand | undefined
  projectLifetime: AbortSignal | undefined
  editor: Editor
  language: ReturnType<typeof createEditorClassification>
  source: Signal<string | undefined>
  dispose: () => void
}

/** The service owns buffers; capability and mode lifecycles are scoped to each record. */
const extension: Factory = defineFactory({
  dependencies: {
    editors: editorsObservations,
    commands: commandsObservations,
    nextProjectSession: nextProjectSessionObservations,
    fileOperations: fileOperationsObservations,
    history: inputs({ projectHistoryObservation }),
  },
  key: 'editors',
  create: ({
    editors: editorsInputs,
    commands,
    nextProjectSession: nextProjectSessionInputs,
    fileOperations: fileOperationsInputs,
    history: historyInputs,
  }) => {
    const editors = signal<readonly Editor[]>([])
    const records = new Map<symbol, EditorRecord>()
    const presentations = signal<readonly EditorViewInstance[]>([])
    const hasViews = computed(() => presentations.value.length > 0)
    const presentationRecords = new Map<
      symbol,
      {
        instance: EditorViewInstance
        modes: ReturnType<typeof createEditorModes>
        dispose: () => void
      }
    >()
    const closedViewState = signal<EditorViewState>({
      available: [],
      selected: undefined,
      binding: {
        type: 'unbound',
      },
    })
    const capabilities = editorsInputs.editorCapabilityFacet
    const views = editorsInputs.editorViewsFacet
    const codeExtensions = editorsInputs.codeEditorsExtensionFacet
    const languages = editorsInputs.editorLanguagesFacet
    const contextBoundary = createEditorContextBoundary()
    // Internal project/service shutdown must still release resources if triggered from contributed code.
    const closeEditor = (id: symbol) => {
      const record = records.get(id)
      if (!record) return
      records.delete(id)
      for (const [viewId, presentation] of presentationRecords) {
        if (presentation.instance.editor === record.editor) {
          presentationRecords.delete(viewId)
          presentation.dispose()
        }
      }
      presentations.value = presentations
        .peek()
        .filter((instance) => instance.editor !== record.editor)
      editors.value = editors.peek().filter((editor) => editor.id !== id)
      record.dispose()
    }
    let disposed = false
    const viewToReveal = signal<{ id: symbol } | undefined>(undefined)
    const service: EditorsService = {
      editors,
      views: presentations,
      viewsForProject: (
        opening = nextProjectSessionInputs.projectSessionService.current.value
          ?.currentSession.value
      ) =>
        opening && !opening.signal.aborted
          ? presentations.value.filter(
              (view) =>
                records.get(view.editor.id)?.projectLifetime === opening.signal
            )
          : [],
      viewToReveal,
      revealView: (id) => {
        if (presentationRecords.has(id)) viewToReveal.value = { id }
      },
      createView: (editor, modeId) => {
        const blocked = contextBoundary.checkCanManageEditors()
        if (blocked) return blocked
        if (!records.has(editor.id)) return new Error('The editor is closed')
        const resources = createEditorCleanup()
        const instance: EditorViewInstance = {
          id: Symbol('editor-view'),
          editor,
          element: signal<HTMLElement | undefined>(undefined),
          codeView: signal<NativeEditorView | undefined>(undefined),
        }
        const modes = createEditorModes(instance, views, contextBoundary)
        resources.onDispose(modes.dispose)
        presentationRecords.set(instance.id, {
          instance,
          modes,
          dispose: resources.dispose,
        })
        presentations.value = [...presentations.peek(), instance]
        if (modeId) modes.select(modeId)
        else modes.refresh()
        if (resources.closed || editor.signal.aborted)
          return new Error('The editor closed during view initialization')
        return instance
      },
      closeView: (id) => {
        const blocked = contextBoundary.checkCanManageEditors()
        if (blocked) return blocked
        const record = presentationRecords.get(id)
        if (!record) return
        presentationRecords.delete(id)
        presentations.value = presentations
          .peek()
          .filter((instance) => instance.id !== id)
        record.dispose()
        if (
          !presentations
            .peek()
            .some((instance) => instance.editor === record.instance.editor)
        )
          closeEditor(record.instance.editor.id)
      },
      createEditor: (contents = '') => service.openEditor(undefined, contents),
      openEditor: (src, contents) => {
        const blocked = contextBoundary.checkCanManageEditors()
        if (blocked) return blocked
        if (disposed) return new Error('The editors service is closed')
        // A later project selection must not adopt resources being constructed for this opening.
        const opening =
          nextProjectSessionInputs.projectSessionService.current.value?.currentSession.peek()
        const projectHistory =
          opening &&
          historyInputs.projectHistoryObservation.current.value?.forSession(
            opening
          )
        const lifetime = opening?.signal
        const resources = createEditorCleanup()
        const source = signal(src)
        const backing: ReturnType<typeof createEditorDocument> =
          createEditorDocument(
            contents,
            () => !readOnly.peek(),
            projectHistory && {
              isolate: () => projectHistory.shouldIsolate(backing.document),
              record: (discarded) =>
                projectHistory.record(backing.document, discarded),
              replayed: (direction) =>
                projectHistory.replayed(direction, backing.document),
            }
          )
        if (projectHistory)
          resources.onDispose(() => projectHistory.forget(backing.document))
        resources.onDispose(backing.dispose)
        const text = backing.document.contents
        const language = createEditorClassification(source, text, languages)
        const readOnly: ReadonlySignal<boolean> = computed(() =>
          editorsInputs.editorReadOnlyPoliciesFacet.value.some(
            (policy) =>
              policy.readOnly.value &&
              matchesEditor(policy.matches, {
                src: source.value ?? '',
                contents: text.value,
                ...language.classification.value,
              })
          )
        )
        const editor: Editor = {
          readOnly,
          ...backing.document,
          get state() {
            return backing.document.state
          },
          id: Symbol(src),
          src: source,
          contents: text,
          classification: language.classification,
        }
        try {
          // Register before contributed code runs, so project shutdown can release partial initialization.
          records.set(editor.id, {
            historyCommand: projectHistory?.run,
            projectLifetime: lifetime,
            editor,
            source,
            language,
            dispose: resources.dispose,
          })
          const close = () => closeEditor(editor.id)
          lifetime?.addEventListener('abort', close, {
            once: true,
          })
          resources.onDispose(() =>
            lifetime?.removeEventListener('abort', close)
          )
          resources.onDispose(
            watchEditorCapabilities(editor, capabilities, contextBoundary)
          )
          if (resources.closed || lifetime?.aborted || disposed) {
            closeEditor(editor.id)
            resources.dispose()
            return new Error('The editor closed during initialization')
          }
          // Subscribers may react to publication; always append to the current collection.
          editors.value = [...editors.peek(), editor]
          return editor
        } catch (cause) {
          closeEditor(editor.id)
          resources.dispose()
          return isErr(cause) ? cause : new Error(String(cause))
        }
      },
      setSource: (id, src) => {
        const blocked = contextBoundary.checkCanManageEditors()
        if (blocked) return blocked
        const record = records.get(id)
        if (!record) return
        record.source.value = src
        for (const presentation of presentationRecords.values())
          if (presentation.instance.editor === record.editor)
            presentation.modes.refresh()
      },
      setLanguage: (id, languageId) => {
        const blocked = contextBoundary.checkCanManageEditors()
        if (blocked) return blocked
        const record = records.get(id)
        if (!record) return new Error('The editor is closed')
        const result = record.language.select(languageId)
        for (const presentation of presentationRecords.values())
          if (presentation.instance.editor === record.editor)
            presentation.modes.refresh()
        return result
      },
      // A departing React panel may render once more after its editor has closed.
      viewState: (instance) =>
        presentationRecords.get(instance.id)?.modes.state ?? closedViewState,
      setView: (id, viewId) => {
        const blocked = contextBoundary.checkCanManageEditors()
        if (blocked) return blocked
        presentationRecords.get(id)?.modes.select(viewId)
      },
      closeEditor: (id) => {
        const blocked = contextBoundary.checkCanManageEditors()
        if (blocked) return blocked
        closeEditor(id)
      },
    }
    const history = createEditorHistory(presentations, (editor) => {
      // Focused commands belong to the opening captured when the editor was created.
      if (editor) return records.get(editor.id)?.historyCommand
      const opening = nextProjectSessionInputs.projectSessionService.current
        .peek()
        ?.currentSession.peek()
      return (
        opening &&
        historyInputs.projectHistoryObservation.current
          .peek()
          ?.forSession(opening).run
      )
    })
    const _editorViewsContribution: InputOf<typeof editorViewsFacet> =
      defineEditorView((host) => {
        const view = createCodeSurface(host, codeExtensions, (callback) =>
          contextBoundary.run(callback)
        )
        const signal = host.instance.codeView as Signal<
          NativeEditorView | undefined
        >
        signal.value = view
        host.onDispose(() => {
          signal.value = undefined
        })
        return view
      })({
        id: 'editors.code',
        label: 'Code',
        matches: '*',
        priority: -100,
        Component: ({ context, active }) =>
          createElement(CodeMirrorView, {
            view: context,
            active,
          }),
      })
    const _keymapEventOwnersContribution: InputOf<
      typeof keymapEventOwnersFacet
    > = {
      id: 'editors.history',
      scope: 'editors.history.focused',
      owns: history.ownsKeyEvent,
    } satisfies InputOf<typeof keymapEventOwnersFacet>
    const _codeEditorsExtensionContribution: InputOf<
      typeof codeEditorsExtensionFacet
    > = {
      id: 'editors.defaults',
      matches: '*',
      extensions: (host) => defaultEditorExtensions(host, history.run),
    } satisfies InputOf<typeof codeEditorsExtensionFacet>
    return {
      items: [
        contribute(editorTabIndicatorsFacet, () => ({
          id: 'editors.read-only',
          component: ReadOnlyIndicator,
        })),
        contribute(editorViewsFacet, () => _editorViewsContribution),
        contribute(
          keymapEventOwnersFacet,
          () => _keymapEventOwnersContribution
        ),
        contribute(
          codeEditorsExtensionFacet,
          () => _codeEditorsExtensionContribution
        ),
        provideCommand({
          ...NEW_EDITOR_COMMAND,
          displayName: 'New editor',
          description: 'Create an empty, unsaved buffer.',
          scopes: GLOBAL_COMMAND_SCOPES,
          icon: 'code',
          needsReview: false,
          onSubmit: () => {
            const editor = service.createEditor()
            if (isErr(editor)) return editor
            const view = service.createView(editor)
            if (isErr(view)) {
              service.closeEditor(editor.id)
              return view
            }
            return editor
          },
        }),
        provideCommand(
          createOpenEditorCommand(
            service,
            () => nextProjectSessionInputs.projectSessionService.current.value,
            () => fileOperationsInputs.fileOperationsService.required()
          )
        ),
        ...editorCloseCommands(service),
        provide(editorsService, service),
      ],
      start: () =>
        effect(() => {
          const scopes = commands.commandScopeService.current.value
          if (!scopes || !hasViews.value) return
          untracked(() => scopes.applyScope(OPEN_EDITOR_VIEWS_SCOPE))
          return () =>
            untracked(() => scopes.removeScope(OPEN_EDITOR_VIEWS_SCOPE))
        }),
      dispose: () => {
        if (disposed) return
        disposed = true
        history.dispose()
        for (const id of [...records.keys()]) closeEditor(id)
      },
    }
  },
})
export default withProjectShellFeature(extension, 'editors')
