import type { Diagnostic } from '@codemirror/lint'
import {
  computed,
  effect,
  signal,
  untracked,
  type Signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import type { Extension } from '@codemirror/state'
import { URI } from 'vscode-uri'
import {
  type EditorResourceHost,
  type Editor,
} from '@src/lib/editors/registry/contract'
import { matchesEditor, editorMatchContext } from '@src/lib/editors/matching'
import { reportRejection } from '@src/lib/trap'
import { projectReads, type LanguageProject } from '@src/lib/lsp/projectReads'
import type { startClient } from '@src/lib/lsp/workspace'
import { type LanguageServer } from '@src/lib/lsp/registry/contract'
import { listProjectFiles } from '@src/lib/projectSession/next/fileTree'

type Client = ReturnType<typeof startClient>

function start(
  opening: LanguageProject,
  server: LanguageServer,
  editors: Set<Editor>
) {
  const current = signal<Client>()
  let pending: Client | undefined
  let revision = 0
  let disposed = false
  const reset = () => {
    revision++
    current.value = undefined
    pending?.dispose()
    pending = undefined
  }
  const disconnect = server.connect(
    projectReads(opening, editors),
    (connection) => {
      if (disposed || opening.signal.aborted) return
      reset()
      if (!connection) return
      const request = revision
      void import('@src/lib/lsp/workspace')
        .then(async ({ startClient }) => {
          if (request !== revision) return
          const root = opening.root()
          const client = startClient(connection, {
            uri: URI.file(root.path).toString(),
            name: root.name,
          })
          pending = client
          await client.ready
          if (request === revision) current.value = client
        })
        .catch((error) => {
          if (request === revision) reportRejection(error)
        })
    }
  )
  return {
    current,
    importPaths: computed(() => {
      const entries = listProjectFiles(opening.root().children ?? [])
      const paths = entries.map((entry) => entry.path)
      return paths.sort().join('\0')
    }),
    users: 0,
    dispose: () => {
      if (disposed) return
      disposed = true
      reset()
      disconnect()
    },
  }
}

/** One session per opening and server. Each matching Editor holds one claim. */
export function createSessions(
  servers: ReadonlySignal<readonly LanguageServer[]>,
  projectFor: (editor: Editor) => LanguageProject | undefined
) {
  const openings = new Map<
    AbortSignal,
    Map<LanguageServer, ReturnType<typeof start>>
  >()
  const reports = new WeakMap<Editor, Signal<readonly Diagnostic[]>>()
  function diagnostics(editor: Editor) {
    let report = reports.get(editor)
    if (!report) {
      report = signal<readonly Diagnostic[]>([])
      reports.set(editor, report)
    }
    return report
  }
  const bindings = new WeakMap<Editor, Signal<Extension>>()
  function binding(editor: Editor) {
    let value = bindings.get(editor)
    if (!value) {
      value = signal<Extension>([])
      bindings.set(editor, value)
    }
    return value
  }
  const buffers = new WeakMap<AbortSignal, Set<Editor>>()
  function setup({ editor, onDispose }: EditorResourceHost) {
    const opening = projectFor(editor)
    if (!opening || opening.signal.aborted) return
    let editors = buffers.get(opening.signal)
    if (!editors) {
      editors = new Set()
      buffers.set(opening.signal, editors)
    }
    const files = editors
    files.add(editor)
    onDispose(() => files.delete(editor))
    const selected = computed(() => {
      const context = editorMatchContext(editor)
      if (!context.src) return undefined
      return servers.value.find((server) =>
        matchesEditor(server.matches, context)
      )
    })
    const extension = binding(editor)
    const languageId = computed(() => editor.classification.value?.languageId)
    onDispose(
      effect(() => {
        const server = selected.value
        if (!server || opening.signal.aborted) return
        let sessions = openings.get(opening.signal)
        if (!sessions) {
          sessions = new Map()
          openings.set(opening.signal, sessions)
        }
        const session =
          sessions.get(server) ?? untracked(() => start(opening, server, files))
        sessions.set(server, session)
        session.users++
        const stop = effect(() => {
          const client = session.current.value
          const path = editor.src.value
          const language = languageId.value
          if (!client || !path) return
          // Recheck KCL imports when a file moves without an edit to the importer.
          if (language === 'kcl') void session.importPaths.value
          const close = untracked(() =>
            client.bind(
              editor,
              URI.file(path).toString(),
              language ?? server.id,
              (next) => {
                extension.value = next
              },
              diagnostics(editor)
            )
          )
          return () => {
            extension.value = []
            close()
          }
        })
        return () => {
          stop()
          if (--session.users === 0) {
            sessions.delete(server)
            session.dispose()
            if (!sessions.size) openings.delete(opening.signal)
          }
        }
      })
    )
    return undefined
  }
  return {
    setup,
    diagnostics,
    binding,
    dispose: () => {
      for (const sessions of openings.values())
        for (const session of sessions.values()) session.dispose()
      openings.clear()
    },
  }
}
