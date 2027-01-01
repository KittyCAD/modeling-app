import { waitForCodeView } from '@src/lib/editors/waitForCodeView'
import {
  readEditorText,
  rememberLineEndings,
} from '@src/lib/editors/textSource'
import { EditorView } from '@codemirror/view'
import { projectHistoryObservation } from '@src/lib/projectSession/next/history'
import { diagnosticSources } from '@src/lib/editorProblems/registry/contract'
import { showDiagnostics } from '@src/lib/editors/diagnostics'
import { inputs, observe } from '@src/registry/inputs'
import { matchesEditor } from '@src/lib/editors/matching'
import { ReadOnlyIndicator } from '@src/lib/editors/ReadOnlyIndicator'
import {
  computed,
  type ReadonlySignal,
  type Signal,
  signal,
} from '@preact/signals-core'
import { CodeArea } from '@src/lib/editors/CodeMirrorView'
import { watchEditorCapabilities } from '@src/lib/editors/capabilities'
import {
  createEditorClassification,
  fileFormat,
} from '@src/lib/editors/classification'
import { createCodeSurface } from '@src/lib/editors/codeSurface'
import { createEditorContextBoundary } from '@src/lib/editors/contextBoundary'
import { defaultEditorExtensions } from '@src/lib/editors/defaults'
import { createEditorDocument } from '@src/lib/editors/document'
import {
  createEditorHistory,
  type HistoryCommand,
} from '@src/lib/editors/history'
import { createEditorCleanup } from '@src/lib/editors/lifecycle'
import { createAreaBindings } from '@src/lib/editors/areaBindings'
import {
  observations as editorsObservations,
  codeEditorsExtensionFacet,
  type Editor,
  type EditorsService,
  type EditorAreaGroup,
  type EditorAreaState,
  editorsService,
  workspaceAreasFacet,
  editorTabIndicatorsFacet,
} from '@src/lib/editors/registry/contract'
import { defineEditorArea } from '@src/lib/editors/areas'
import {
  observations as nextProjectSessionObservations,
  type OpenProjectSession,
} from '@src/lib/projectSession/next/contract'
import { isErr, reportRejection } from '@src/lib/trap'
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
  opening: OpenProjectSession | undefined
  editor: Editor
  language: ReturnType<typeof createEditorClassification>
  source: Signal<string | undefined>
  dispose: () => void
}

/** The service owns buffers; capability and Area lifecycles are scoped to each record. */
const extension: Factory = defineFactory({
  dependencies: {
    editors: editorsObservations,
    reports: observe(diagnosticSources),
    nextProjectSession: nextProjectSessionObservations,
    history: inputs({ projectHistoryObservation }),
  },
  key: 'editors',
  create: ({
    editors: editorsInputs,
    reports,
    nextProjectSession: nextProjectSessionInputs,
    history: historyInputs,
  }) => {
    const editors = signal<readonly Editor[]>([])
    const records = new Map<symbol, EditorRecord>()
    const presentations = signal<readonly EditorAreaGroup[]>([])
    const presentationRecords = new Map<
      symbol,
      {
        instance: EditorAreaGroup
        targets: Signal<ReadonlyMap<string, EditorAreaGroup>>
        bindings: ReturnType<typeof createAreaBindings>
        dispose: () => void
      }
    >()
    const closedAreaState = signal<EditorAreaState>({
      available: [],
      selected: undefined,
      binding: {
        type: 'unbound',
      },
    })
    const capabilities = editorsInputs.editorCapabilityFacet
    const fileAreas = computed(() =>
      editorsInputs.workspaceAreasFacet.value.filter(
        (area) => area.scope === 'file'
      )
    )
    const codeExtensions = editorsInputs.codeEditorsExtensionFacet
    const formats = editorsInputs.editorFileFormatsFacet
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
    const areaToReveal = signal<{ id: symbol; areaId?: string } | undefined>(
      undefined
    )
    const service: EditorsService = {
      editors,
      openingFor: (editor) => records.get(editor.id)?.opening,
      areaGroups: presentations,
      currentProjectAreaGroups: computed(() => {
        const opening =
          nextProjectSessionInputs.projectSessionService.current.value
            ?.currentSession.value
        return opening ? service.areaGroupsForProject(opening) : []
      }),
      areaGroupsForProject: (opening) =>
        opening.signal.aborted
          ? []
          : presentations.value.filter(
              (view) => service.openingFor(view.editor) === opening
            ),
      areaTarget: (ownerId, areaId) => {
        const owner = presentationRecords.get(ownerId)
        return owner?.targets.value.get(areaId) ?? owner?.instance
      },
      attachAreaTarget: (owner, areaId, target) => {
        const targets = presentationRecords.get(owner.id)?.targets
        if (!targets || target.editor !== owner.editor) return () => {}
        targets.value = new Map(targets.peek()).set(areaId, target)
        return () => {
          if (targets.peek().get(areaId) !== target) return
          const next = new Map(targets.peek())
          next.delete(areaId)
          targets.value = next
        }
      },
      areaToReveal,
      revealArea: (id, areaId) => {
        if (presentationRecords.has(id)) areaToReveal.value = { id, areaId }
      },
      consumeAreaReveal: (request) => {
        if (areaToReveal.peek() !== request) return false
        areaToReveal.value = { id: request.id }
        return true
      },
      createAreaGroup: (editor, areaId) => {
        const blocked = contextBoundary.checkCanManageEditors()
        if (blocked) return blocked
        if (!records.has(editor.id)) return new Error('The editor is closed')
        const resources = createEditorCleanup()
        const instance: EditorAreaGroup = {
          id: Symbol('editor-area-group'),
          editor,
          element: signal<HTMLElement | undefined>(undefined),
          codeView: signal<EditorView | undefined>(undefined),
        }
        const bindings = createAreaBindings(
          instance,
          fileAreas,
          contextBoundary
        )
        resources.onDispose(bindings.dispose)
        presentationRecords.set(instance.id, {
          targets: signal(new Map<string, EditorAreaGroup>()),
          instance,
          bindings,
          dispose: resources.dispose,
        })
        presentations.value = [...presentations.peek(), instance]
        if (areaId) bindings.select(areaId)
        else bindings.refresh()
        if (resources.closed || editor.signal.aborted)
          return new Error('The editor closed during view initialization')
        return instance
      },
      closeAreaGroup: (id) => {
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
      openEditor: (src, input, owner) => {
        const blocked = contextBoundary.checkCanManageEditors()
        if (blocked) return blocked
        if (disposed) return new Error('The editors service is closed')
        // A later project selection must not adopt resources being constructed for this opening.
        const opening =
          owner ??
          nextProjectSessionInputs.projectSessionService.current.value?.currentSession.peek()
        if (opening?.signal.aborted)
          return new Error('The project opening is closed')
        // Decide once at open. Renaming a binary file or removing its Area
        // must never turn its empty text document into a writable source.
        const format =
          typeof input !== 'string' && src
            ? fileFormat(src, formats.peek())
            : undefined
        const binary =
          typeof input !== 'string' && format?.representation === 'binary'
            ? { bytes: signal(input.bytes), mediaType: format.mediaType }
            : undefined
        const contents =
          typeof input === 'string'
            ? input
            : binary
              ? ''
              : readEditorText(input.bytes, input.approvedBytes)
        if (isErr(contents)) return contents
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
        const language = createEditorClassification(
          source,
          text,
          languages,
          formats,
          binary?.mediaType
        )
        const readOnly: ReadonlySignal<boolean> = computed(
          () =>
            !!binary ||
            editorsInputs.editorReadOnlyPoliciesFacet.value.some(
              (policy) =>
                (typeof policy.readOnly === 'function'
                  ? policy.readOnly(opening, source.value ?? '')
                  : policy.readOnly.value) &&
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
          binary: binary?.bytes,
          get state() {
            return backing.document.state
          },
          id: Symbol(src),
          src: source,
          contents: text,
          classification: language.classification,
        }
        try {
          if (typeof input !== 'string' && !binary)
            rememberLineEndings(editor, contents)
          // Register before contributed code runs, so project shutdown can release partial initialization.
          records.set(editor.id, {
            historyCommand: projectHistory
              ? (direction, documentOnly) =>
                  projectHistory.run(
                    direction,
                    documentOnly ? backing.document : undefined
                  )
              : undefined,
            opening,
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
            presentation.bindings.refresh()
      },
      setLanguage: (id, languageId) => {
        const blocked = contextBoundary.checkCanManageEditors()
        if (blocked) return blocked
        const record = records.get(id)
        if (!record) return new Error('The editor is closed')
        const result = record.language.select(languageId)
        for (const presentation of presentationRecords.values())
          if (presentation.instance.editor === record.editor)
            presentation.bindings.refresh()
        return result
      },
      // A departing React panel may render once more after its editor has closed.
      areaState: (instance) =>
        presentationRecords.get(instance.id)?.bindings.state ?? closedAreaState,
      bindArea: (instance, areaId, config) =>
        presentationRecords.get(instance.id)?.bindings.bindArea(areaId, config),
      observeBinding: (instance, areaId) =>
        presentationRecords.get(instance.id)?.bindings.observeBinding(areaId) ??
        signal(undefined),
      selectArea: (id, viewId) => {
        const blocked = contextBoundary.checkCanManageEditors()
        if (blocked) return blocked
        presentationRecords.get(id)?.bindings.select(viewId)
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
      const projectHistory =
        opening &&
        historyInputs.projectHistoryObservation.current
          .peek()
          ?.forSession(opening)
      return projectHistory && ((direction) => projectHistory.run(direction))
    })
    const codeArea: InputOf<typeof workspaceAreasFacet> = defineEditorArea(
      (host) => {
        const surface = createCodeSurface(host, codeExtensions, (callback) =>
          contextBoundary.run(callback)
        )
        const signal = host.instance.codeView as Signal<EditorView | undefined>
        signal.value = surface.view
        host.onDispose(() => {
          signal.value = undefined
        })
        return surface
      }
    )({
      id: 'editors.code',
      Unbound: () =>
        createElement(
          'p',
          { className: 'm-auto p-4 text-center text-sm text-2' },
          'Select a file to edit its code.'
        ),
      fixer: {
        priority: 0,
        text: {
          available: (_, group) => !group.editor.readOnly.value,
          fix({ group, problems, signal }) {
            const doc = group.editor.state.doc
            const first = problems[0]
            const binding = service.observeBinding?.(group, 'editors.code')
            const text = group.editor.contents.peek()
            void waitForCodeView(
              service,
              group,
              signal,
              () =>
                group.editor.contents.value === text &&
                binding?.value?.type !== 'error'
            )
              .then((view) => {
                if (
                  signal.aborted ||
                  !view?.dom.isConnected ||
                  !view.state.doc.eq(doc)
                )
                  return
                view.dispatch({
                  selection: { anchor: first.from, head: first.to },
                  // The gutter marker sits on the first line of a multiline error.
                  effects: EditorView.scrollIntoView(first.from, {
                    y: 'center',
                  }),
                })
                view.focus()
              })
              .catch(reportRejection)
            return undefined
          },
        },
      },
      icon: 'code',
      zookeeper: {
        placement: 'right',
        state(group) {
          const editor = group?.codeView.value
          if (!editor) return
          const { doc, selection } = editor.state
          return {
            line: doc.lineAt(selection.main.head).number,
            lines: doc.lines,
            hasSelection: !selection.main.empty,
          }
        },
        actions: [
          {
            id: 'revealLine',
            label: 'Revealed a line in Code',
            description:
              'Scroll the code editor to a one-based line number without changing the selection.',
            run(group, value) {
              const editor = group?.codeView.peek()
              const line = Number(value)
              if (
                !editor ||
                !Number.isInteger(line) ||
                line < 1 ||
                line > editor.state.doc.lines
              )
                return new Error(
                  'Choose an existing line in the open code editor.'
                )
              editor.dispatch({
                effects: EditorView.scrollIntoView(
                  editor.state.doc.line(line).from,
                  { y: 'center' }
                ),
              })
            },
          },
        ],
      },
      independentSurface: true,
      focusPriority: 50,
      label: 'Text Editor',
      matches: ({ representation }) => representation !== 'binary',
      priority: -100,
      Component: ({ context, active, editor, instance, workspaceRole }) =>
        createElement(CodeArea, {
          opening: service.openingFor(editor)?.signal,
          isPreviewTarget: (ownerId: symbol) =>
            workspaceRole !== 'additional' &&
            service.areaTarget(ownerId, 'editors.code') === instance,
          editor,
          ...context,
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
      extensions: (host) => {
        showDiagnostics(host, reports)
        return defaultEditorExtensions(host, history.run)
      },
    } satisfies InputOf<typeof codeEditorsExtensionFacet>
    return {
      items: [
        contribute(editorTabIndicatorsFacet, () => ({
          id: 'editors.read-only',
          component: ReadOnlyIndicator,
        })),
        contribute(workspaceAreasFacet, () => codeArea),
        contribute(
          keymapEventOwnersFacet,
          () => _keymapEventOwnersContribution
        ),
        contribute(keymapEventOwnersFacet, () => ({
          id: 'editors.code-preview',
          scope: 'editors.code-preview',
          owns: (event) =>
            event.target instanceof Element &&
            event.target.closest('[data-code-preview]') !== null,
        })),
        contribute(
          codeEditorsExtensionFacet,
          () => _codeEditorsExtensionContribution
        ),
        provide(editorsService, service),
      ],
      dispose: () => {
        if (disposed) return
        disposed = true
        history.dispose()
        for (const id of [...records.keys()]) closeEditor(id)
      },
    }
  },
})
export default extension
