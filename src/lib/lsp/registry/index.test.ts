import { diagnosticSources } from '@src/lib/editorProblems/registry/contract'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { StreamMessageReader, StreamMessageWriter } from 'vscode-jsonrpc/node'
import jsonExtension from '@src/lib/json/registry'
import {
  autocompletion,
  currentCompletions,
  snippet,
  startCompletion,
} from '@codemirror/autocomplete'
import { foldable } from '@codemirror/language'
import { kclExtensions } from '@src/lib/kcl/lsp/extensions'
import { diagnosticCount } from '@codemirror/lint'
import { LSPPlugin, renameSymbol, type Transport } from '@codemirror/lsp-client'
import { fireEvent, within } from '@testing-library/react'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import editorsExtension from '@src/lib/editors/registry'
import {
  editorLanguagesFacet,
  editorsService,
} from '@src/lib/editors/registry/contract'
import { codeSurface, requireSuccess } from '@src/lib/editors/testViews'
import languageServices from '@src/lib/lsp/registry'
import {
  languageServersFacet,
  type LanguageServer,
} from '@src/lib/lsp/registry/contract'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { Registry, contribute, provide, slot } from 'plankton'
import { beforeAll, expect, it, vi } from 'vitest'

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})

function server() {
  const handlers = new Set<(message: string) => void>()
  const receive = (message: object) => {
    for (const handle of handlers)
      handle(JSON.stringify({ jsonrpc: '2.0', ...message }))
  }
  const messages: { method: string; params: unknown }[] = []
  const transport: Transport = {
    subscribe: (fn) => handlers.add(fn),
    unsubscribe: (fn) => handlers.delete(fn),
    send(message) {
      const request = JSON.parse(message) as {
        id?: number
        method: string
        params: unknown
      }
      messages.push(request)
      if (request.id === undefined) return
      const result =
        request.method === 'initialize'
          ? {
              capabilities: {
                renameProvider: true,
                textDocumentSync: 1,
                completionProvider: {},
                foldingRangeProvider: true,
              },
            }
          : request.method === 'textDocument/foldingRange'
            ? [{ startLine: 22, endLine: 36 }]
            : [{ label: 'extrude' }]
      queueMicrotask(() =>
        receive({
          id: request.id,
          result: request.method === 'textDocument/rename' ? null : result,
        })
      )
    },
  }
  return {
    transport,
    notifyAnalysis: (version: number) =>
      receive({
        method: 'kcl/documentAnalysisUpdated',
        params: { uri: 'file:///one/main.kcl', version },
      }),
    messages: (method: string) =>
      messages
        .filter((m) => m.method === 'textDocument/' + method)
        .map((m) => m.params),
    notify: (
      version: number | undefined,
      diagnostics: unknown[],
      uri = 'file:///one/main.kcl'
    ) =>
      receive({
        method: 'textDocument/publishDiagnostics',
        params: { uri, version, diagnostics },
      }),
  }
}

async function setup(enabled = true) {
  const support = slot(enabled ? [languageServices] : [], Symbol())
  const registry = new Registry()
  const projects = createProjectSessionService({
    readFile: async () => new Uint8Array(),
    writeFile: async () => {},
  })
  const workers: {
    files: Parameters<LanguageServer['connect']>[0]
    publish: Parameters<LanguageServer['connect']>[1]
    dispose: ReturnType<typeof vi.fn>
  }[] = []
  const kcl: LanguageServer = {
    id: 'kcl',
    matches: ({ languageId }) => languageId === 'kcl',
    connect: (files, publish) => {
      const dispose = vi.fn()
      workers.push({ files, publish, dispose })
      return dispose
    },
  }
  await registry.configure([
    editorsExtension,
    support,
    provide(projectSessionService, projects),
    contribute(editorLanguagesFacet, () => ({
      id: 'kcl',
      matches: '.kcl' as const,
    })),
    contribute(languageServersFacet, () => kcl),
    jsonExtension,
  ])
  const open = (path: string) =>
    projects.openProject({
      metadata: { title: 'project', readWriteAccess: true },
      contents: {
        path,
        name: 'project',
        children: [
          { name: 'main.kcl', path: path + '/main.kcl', children: null },
        ],
      },
    })
  open('/one')
  return {
    registry,
    workers,
    open,
    projects,
    support,
    editors: registry.required(editorsService),
  }
}

const issue = {
  range: { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } },
  message: 'Unknown name',
}

it('leaves a standalone Editor unbound when language support starts after project selection', async () => {
  const { registry, editors, projects, open, workers, support } =
    await setup(false)
  try {
    projects.closeProject()
    requireSuccess(editors.openEditor('/one/main.kcl', 'standalone'))
    open('/one')
    const owned = requireSuccess(
      editors.openEditor('/one/another.kcl', 'owned')
    )
    await registry.replace(support, [languageServices])
    const client = server()
    workers[0].publish(client)
    await vi.waitFor(() =>
      expect(client.messages('didOpen')).toEqual([
        {
          textDocument: expect.objectContaining({
            uri: 'file:///one/another.kcl',
            text: 'owned',
          }),
        },
      ])
    )
    editors.closeEditor(owned.id)
    expect(workers[0].dispose).toHaveBeenCalledOnce()
  } finally {
    await registry.dispose()
  }
})

it('moves past the snippet on Tab even when a completion is ready', async () => {
  const { registry, workers, editors } = await setup()
  try {
    const editor = requireSuccess(editors.openEditor('/one/main.kcl', ''))
    const view = codeSurface(editors, editor)
    const client = server()
    workers[0].publish({
      ...client,
      extensions: [
        { editorExtension: autocompletion({ interactionDelay: 0 }) },
      ],
    })
    await vi.waitFor(() => expect(client.messages('didOpen')).toHaveLength(1))
    snippet('f(#{ext})#{}')(view, null, 0, 0)
    view.dispatch({ selection: { anchor: 5 } })
    expect(startCompletion(view)).toBe(true)
    await vi.waitFor(() =>
      expect(currentCompletions(view.state)[0]?.label).toBe('extrude')
    )
    view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }))
    expect(view.state.doc.toString()).toBe('f(ext)')
    expect(view.state.selection.main.head).toBe(6)
    expect(currentCompletions(view.state)).toHaveLength(0)
  } finally {
    await registry.dispose()
  }
})

it('shares completions, edits and versioned diagnostics across Code surfaces', async () => {
  const { registry, workers, editors } = await setup()
  try {
    const editor = requireSuccess(editors.openEditor('/one/main.kcl', 'ext'))
    const first = requireSuccess(editors.createAreaGroup(editor))
    const second = requireSuccess(editors.createAreaGroup(editor))
    const view = first.codeView.peek()!
    const client = server()
    workers[0].publish({ ...client, requireDiagnosticVersion: true })
    await vi.waitFor(() =>
      expect(client.messages('didOpen')).toEqual([
        {
          textDocument: {
            uri: 'file:///one/main.kcl',
            languageId: 'kcl',
            version: 1,
            text: 'ext',
          },
        },
      ])
    )
    view.dispatch({ selection: { anchor: 3 } })
    expect(startCompletion(view)).toBe(true)
    await vi.waitFor(() =>
      expect(
        currentCompletions(view.state).map((item) => item.label)
      ).toContain('extrude')
    )
    client.notify(1, [issue])
    await vi.waitFor(() => expect(diagnosticCount(view.state)).toBe(1))
    expect(diagnosticCount(second.codeView.peek()!.state)).toBe(1)
    view.dispatch({ changes: { from: 3, insert: 'rude' } })
    await vi.waitFor(() =>
      expect(client.messages('didChange')).toEqual([
        {
          textDocument: { uri: 'file:///one/main.kcl', version: 2 },
          contentChanges: [{ text: 'extrude' }],
        },
      ])
    )
    expect(
      new TextDecoder().decode(await workers[0].files.readFile('/one/main.kcl'))
    ).toBe('extrude')
    client.notify(2, [])
    client.notify(1, [issue])
    client.notify(undefined, [issue])
    client.notify(2, [
      { ...issue, range: { ...issue.range, end: { line: 2, character: 0 } } },
      { ...issue, range: { ...issue.range, end: { line: 0, character: 99 } } },
      { ...issue, range: { start: issue.range.end, end: issue.range.start } },
    ])
    expect(diagnosticCount(view.state)).toBe(0)
    editors.closeAreaGroup(first.id)
    expect(client.messages('didClose')).toHaveLength(0)
    client.notify(2, [issue])
    await vi.waitFor(() =>
      expect(diagnosticCount(second.codeView.peek()!.state)).toBe(1)
    )
    const third = requireSuccess(editors.createAreaGroup(editor))
    await vi.waitFor(() =>
      expect(diagnosticCount(third.codeView.peek()!.state)).toBe(1)
    )
    editors.closeAreaGroup(third.id)
    requireSuccess(editors.openEditor('/one/another.kcl', ''))
    editors.closeAreaGroup(second.id)
    await vi.waitFor(() => expect(client.messages('didClose')).toHaveLength(1))
  } finally {
    await registry.dispose()
  }
})

it('shares analysis across Code surfaces and refreshes only the reported version', async () => {
  const { registry, workers, editors } = await setup()
  try {
    const editor = requireSuccess(
      editors.openEditor(
        '/one/main.kcl',
        '// café\nfn answer() {\n  return 42\n}'
      )
    )
    const first = requireSuccess(
      editors.createAreaGroup(editor)
    ).codeView.peek()!
    const client = server()
    workers[0].publish({ ...client, extensions: kclExtensions() })
    const folded = (view: typeof first) => {
      const row = view.state.doc.line(2)
      return foldable(view.state, row.from, row.to)
    }
    await vi.waitFor(() => expect(folded(first)).not.toBeNull())
    const second = requireSuccess(
      editors.createAreaGroup(editor)
    ).codeView.peek()!
    await vi.waitFor(() => expect(folded(second)).toEqual(folded(first)))
    expect(client.messages('foldingRange')).toHaveLength(1)

    first.dispatch({
      changes: { from: first.state.doc.length, insert: '\nbroken = (' },
    })
    await vi.waitFor(() => expect(client.messages('didChange')).toHaveLength(1))
    client.notifyAnalysis(1)
    expect(client.messages('foldingRange')).toHaveLength(1)
    client.notifyAnalysis(2)
    await vi.waitFor(() =>
      expect(client.messages('foldingRange')).toHaveLength(2)
    )
  } finally {
    await registry.dispose()
  }
})

it('rebinds live surfaces on rename and restart, and rejects a retired project’s replies', async () => {
  const { registry, workers, editors, open } = await setup()
  try {
    const editor = requireSuccess(editors.openEditor('/one/main.kcl', 'one'))
    const view = requireSuccess(
      editors.createAreaGroup(editor)
    ).codeView.peek()!
    const first = server()
    workers[0].publish(first)
    await vi.waitFor(() => expect(first.messages('didOpen')).toHaveLength(1))
    editors.setSource(editor.id, '/one/new.kcl')
    await vi.waitFor(() =>
      expect(LSPPlugin.get(view)?.uri).toBe('file:///one/new.kcl')
    )
    expect(first.messages('didClose')).toEqual([
      { textDocument: { uri: 'file:///one/main.kcl' } },
    ])
    expect(workers).toHaveLength(1)
    const restarted = server()
    workers[0].publish(restarted)
    await vi.waitFor(() =>
      expect(restarted.messages('didOpen')).toHaveLength(1)
    )
    first.notify(1, [issue], 'file:///one/new.kcl')
    expect(diagnosticCount(view.state)).toBe(0)
    restarted.notify(1, [issue], 'file:///one/new.kcl')
    await vi.waitFor(() => expect(diagnosticCount(view.state)).toBe(1))
    open('/two')
    expect(workers[0].dispose).toHaveBeenCalledOnce()
    requireSuccess(editors.openEditor('/two/main.kcl', 'two'))
    const next = server()
    workers[0].publish(next)
    workers[1].publish(next)
    await vi.waitFor(() =>
      expect(next.messages('didOpen')).toEqual([
        {
          textDocument: {
            uri: 'file:///two/main.kcl',
            languageId: 'kcl',
            version: 1,
            text: 'two',
          },
        },
      ])
    )
    await expect(workers[1].files.readFile('/one/new.kcl')).rejects.toThrow(
      'project file'
    )
  } finally {
    await registry.dispose()
  }
})

const started = vi.fn()
const terminate = vi.fn()

// Run Microsoft's server over stdio in Node while exercising the app's worker transport.
vi.mock('@src/lib/json/worker.ts?worker', () => ({
  default: class {
    onmessage?: (event: MessageEvent) => void
    private child = spawn(
      process.execPath,
      [
        createRequire(import.meta.url).resolve(
          'vscode-json-languageserver/bin/vscode-json-languageserver'
        ),
        '--stdio',
      ],
      { stdio: 'pipe' }
    )
    private reader = new StreamMessageReader(this.child.stdout)
    private writer = new StreamMessageWriter(this.child.stdin)
    constructor() {
      started()
      this.reader.listen((data) =>
        this.onmessage?.(new MessageEvent('message', { data }))
      )
    }
    postMessage(message: Parameters<StreamMessageWriter['write']>[0]) {
      return this.writer.write(message)
    }
    terminate() {
      terminate()
      this.reader.dispose()
      this.writer.dispose()
      this.child.kill()
    }
  },
}))

it('explains a refused rename in the requesting Code surface', async () => {
  const { registry, workers, editors } = await setup()
  try {
    const code = 'width = 3\nlength = width * 2'
    const editor = requireSuccess(editors.openEditor('/one/main.kcl', code))
    const first = requireSuccess(
      editors.createAreaGroup(editor)
    ).codeView.peek()!
    const second = requireSuccess(
      editors.createAreaGroup(editor)
    ).codeView.peek()!
    const client = server()
    workers[0].publish({ ...client, extensions: kclExtensions() })
    await vi.waitFor(() =>
      expect(
        LSPPlugin.get(second)?.client.serverCapabilities?.renameProvider
      ).toBe(true)
    )
    second.dispatch({ selection: { anchor: code.lastIndexOf('width') } })
    expect(renameSymbol(second)).toBe(true)
    const form = within(second.dom)
    const input = form.getByRole('textbox', {
      name: /New name \(start at the declaration\)/,
    })
    fireEvent.change(input, { target: { value: 'panelWidth' } })
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 })
    await vi.waitFor(() => expect(client.messages('rename')).toHaveLength(1))
    const hint = /Try an unused name at the symbol’s declaration/
    await form.findByText(hint)
    expect(within(first.dom).queryByText(hint)).toBeNull()
    expect(editor.state.doc.toString()).toBe(code)
  } finally {
    await registry.dispose()
  }
})

it('starts a real JSON server only for JSON and clears its diagnostics after an edit', async () => {
  const { registry, editors, workers } = await setup()
  try {
    requireSuccess(editors.openEditor('/one/notes.txt', 'notes'))
    expect(started).not.toHaveBeenCalled()
    const json = requireSuccess(
      editors.openEditor('/one/config.json', '{"bad": }')
    )
    const view = requireSuccess(editors.createAreaGroup(json)).codeView.peek()!
    await vi.waitFor(
      () => expect(diagnosticCount(view.state)).toBeGreaterThan(0),
      { timeout: 5000 }
    )
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: '{}' },
    })
    await vi.waitFor(() => expect(diagnosticCount(view.state)).toBe(0), {
      timeout: 5000,
    })
    expect(workers).toHaveLength(0)
    const second = requireSuccess(editors.openEditor('/one/other.JSON', '{}'))
    expect(second.classification.peek()?.languageId).toBe('json')
    expect(started).toHaveBeenCalledOnce()
    editors.setSource(json.id, '/one/config.txt')
    expect(terminate).not.toHaveBeenCalled()
    editors.setSource(second.id, '/one/other.txt')
    expect(terminate).toHaveBeenCalledOnce()
  } finally {
    await registry.dispose()
  }
}, 15000)

it('publishes versioned warnings before Code is bound and withdraws them on edits and disconnect', async () => {
  const { registry, editors, workers } = await setup()
  try {
    const editor = requireSuccess(editors.openEditor('/one/main.kcl', 'ext'))
    const client = server()
    workers[0].publish({ ...client, requireDiagnosticVersion: true })
    await vi.waitFor(() => expect(client.messages('didOpen')).toHaveLength(1))
    const warning = { ...issue, severity: 2 }
    client.notify(1, [warning])
    const group = requireSuccess(editors.createAreaGroup(editor))
    const read = () => registry.get(diagnosticSources)(group).problems
    expect(read()).toMatchObject([
      { severity: 'warning', message: issue.message },
    ])
    editor.dispatch({ changes: { from: 3, insert: 'rude' } })
    expect(read()).toEqual([])
    await vi.waitFor(() => expect(client.messages('didChange')).toHaveLength(1))
    client.notify(1, [warning])
    expect(read()).toEqual([])
    client.notify(2, [warning])
    expect(read()).toHaveLength(1)
    workers[0].publish(undefined)
    expect(read()).toEqual([])
  } finally {
    await registry.dispose()
  }
})

it('refreshes a failed import on a project tree change without editing its owner', async () => {
  const { registry, workers, editors, projects } = await setup()
  try {
    const text = 'import "side.kcl" as side'
    const editor = requireSuccess(editors.openEditor('/one/main.kcl', text))
    const group = requireSuccess(editors.createAreaGroup(editor))
    const view = group.codeView.peek()!
    const client = server()
    workers[0].publish({ ...client, requireDiagnosticVersion: true })
    await vi.waitFor(() => expect(client.messages('didOpen')).toHaveLength(1))
    client.notify(1, [{ ...issue, severity: 1, message: 'Missing side.kcl' }])
    await vi.waitFor(() => expect(diagnosticCount(view.state)).toBe(1))
    const session = projects.currentSession.peek()!
    projects.updateMetadata(session, { title: 'Updated' })
    expect(client.messages('didClose')).toHaveLength(0)
    projects.applyFileMutation(session, {
      type: 'created',
      path: '/one/side.kcl',
    })
    await vi.waitFor(() =>
      expect(client.messages('didOpen').at(-1)).toEqual({
        textDocument: {
          uri: 'file:///one/main.kcl',
          languageId: 'kcl',
          version: 2,
          text,
        },
      })
    )
    expect(client.messages('didOpen')).toHaveLength(2)
    const project = session.project.peek()
    projects.updateProject(session, {
      ...project,
      contents: {
        ...project.contents,
        children: [...project.contents.children].reverse(),
      },
    })
    expect(client.messages('didOpen')).toHaveLength(2)
    expect(client.messages('didClose')).toHaveLength(1)
    client.notify(2, [])
    client.notify(1, [issue])
    expect(registry.get(diagnosticSources)(group).problems).toEqual([])
    await vi.waitFor(() => expect(diagnosticCount(view.state)).toBe(0))
    expect(view.state.doc.toString()).toBe(text)
    expect(workers).toHaveLength(1)
    client.notify(2, [issue])
    await vi.waitFor(() => expect(diagnosticCount(view.state)).toBe(1))
  } finally {
    await registry.dispose()
  }
})
