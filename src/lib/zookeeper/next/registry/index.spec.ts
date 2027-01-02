import { stepConversion } from '@src/lib/stepConversion/registry/contributions'
import { attachments } from '@src/lib/zookeeper/attachments'
import { notificationsService } from '@src/lib/notifications/registry/contract'
import { createCloudProjectStorageProvider } from '@src/lib/cloudProjects/storage'
import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { projectStorageProvidersFacet } from '@src/lib/projectSession/storage'
import { diagnosticSources } from '@src/lib/editorProblems/registry/contract'
import { contribute, provide, Registry, type Extension } from 'plankton'
import { expect, it, vi, onTestFinished } from 'vitest'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { requireSuccess } from '@src/lib/editors/testViews'
import saveExtension from '@src/lib/save/registry'

import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createMemoryFileSystem } from '@src/lib/fs-zds/memory'
import nodefs from '@src/lib/fs-zds/nodefs'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import {
  createProjectHistory,
  projectHistoryService,
} from '@src/lib/projectSession/next/history'
import { createProjectOperations } from '@src/lib/projectSession/projectOperations'
import { batch, signal } from '@preact/signals-core'
import { decode } from '@msgpack/msgpack'
import zookeeper from '@src/lib/zookeeper/next/registry'
import {
  workspaceVisibility,
  workspaceVisibilityService,
} from '@src/lib/workspaces/registry/visibility'
import { createArrangement } from '@src/lib/workspaces/layout'
import { homeComposer } from '@src/lib/workspaces/presets'
import {
  projectBehaviorsFacet,
  chatService,
  zookeeperQuickPromptService,
} from '@src/lib/zookeeper/next/registry/contract'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import {
  fileOperationsService,
  projectOperationsService,
} from '@src/registry/contracts/fileOperations'
import sources from '@src/lib/projectSession/registry/sources'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
class Connection extends EventTarget {
  static current: Connection | undefined
  onmessage?: (event: MessageEvent) => void
  close = vi.fn()
  send = vi.fn()
  constructor() {
    super()
    Connection.current = this
    queueMicrotask(() => this.dispatchEvent(new Event('open')))
  }
  receive(payload: unknown) {
    this.onmessage?.(
      new MessageEvent('message', { data: JSON.stringify(payload) })
    )
  }
}

async function setup(cloud = false, extras: Extension = []) {
  Connection.current = undefined
  vi.stubGlobal('WebSocket', Connection)
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })

  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const fs = createMemoryFileSystem(nodefs.impl)
  const root = fs.resolve('/projects/demo')
  const path = (name: string) => fs.join(root, name)
  const main = path('main.kcl'),
    part = path('part.kcl')
  const put = (path: string, text: string) =>
    fs.writeFile(path, new TextEncoder().encode(text))
  await fs.mkdir(root, { recursive: true })
  await put(main, 'a')
  await put(part, 'b')
  await put(path('notes.md'), 'c')
  await put(path('part.step'), 'd')
  await put(path('private.env'), 'e')
  const scheduler = createFileOperationsScheduler(fs)
  const files = scheduler.operations
  const projects = createProjectSessionService(files)
  const opening = projects.openProject({
    ...(cloud
      ? { storage: { type: 'cloud' as const, projectId: 'demo' } }
      : {}),
    contents: {
      name: 'demo',
      path: root,
      children: [
        { name: 'main.kcl', path: main, children: null },
        { name: 'part.kcl', path: part, children: null },
        ...['notes.md', 'part.step', 'private.env'].map((name) => ({
          name,
          path: path(name),
          children: null,
        })),
      ],
    },
    metadata: { title: 'demo', readWriteAccess: true, defaultFile: 'part.kcl' },
  })
  const history = createProjectHistory(opening.signal)
  const registry = new Registry()
  const signedIn = signal(true)
  const user = signal({ id: 'test' })
  const token = signal('test')
  const auth = {
    isLoggedIn: signedIn,
    user,
    token,
  } as unknown as AuthRegistryService
  onTestFinished(async () => {
    projects.closeProject()
    await registry.dispose()
    await scheduler.dispose()
  })
  const success = vi.fn()
  const provider = createCloudProjectStorageProvider(
    {
      root: fs.resolve('/projects'),
      idFor: () => 'demo',
      savedRevision: () => 'r1',
    } as unknown as CloudStorageService,
    fs,
    signal(false)
  )
  await registry.configure([
    extras,
    contribute(
      projectStorageProvidersFacet,
      () => (path) => (cloud ? provider(path) : undefined)
    ),
    provide(notificationsService, {
      success,
      error: vi.fn(),
      info: vi.fn(),
      loading: vi.fn(),
    }),
    zookeeper,
    workspaceVisibility,
    sources,
    provide(authService, auth),
    provide(fileOperationsService, files),
    provide(
      projectOperationsService,
      createProjectOperations({ operations: files, wasm: vi.fn() })
    ),
    provide(projectSessionService, projects),
    provide(projectHistoryService, { forSession: () => history }),
    editorsExtension,
    saveExtension,
  ])

  expect(registry.get(workspaceAreasFacet).map((item) => item.id)).toEqual(
    expect.arrayContaining(['ttc', 'home.composer', 'zookeeper.recent'])
  )
  const service = registry.required(chatService)
  await service.value?.drafts.loaded
  const directory = service.value?.directory
  if (!directory) return Promise.reject(new Error('No conversation service'))
  const editor = requireSuccess(
    registry.required(editorsService).openEditor(main, 'a', opening)
  )
  return {
    directory,
    opening,
    projects,
    root,
    editor,
    main,
    success,
    history,
    registry,
    service,
    signedIn,
    switchAccount: () => {
      batch(() => {
        user.value = { id: 'another-user' }
        token.value = 'another-token'
      })
    },
    fs,
    part,
  }
}

it('retires the old directory even when a different account keeps the same project open', async () => {
  const { directory, opening, switchAccount, service, root } = await setup()
  const original = directory.get(opening)
  original.draft.value = 'private'
  original.send()
  await vi.waitFor(() => expect(Connection.current?.onmessage).toBeTruthy())
  const socket = Connection.current!
  switchAccount()
  const replacement = service.value!
  await replacement.drafts.loaded
  expect(socket.close).toHaveBeenCalled()
  expect(replacement.directory.get(opening).draft.peek()).toBe('')
  expect(directory.ask(opening, 'late prompt')).toBeInstanceOf(Error)
  expect(
    directory.deliver(opening, {
      project: { kind: 'local', path: root },
      id: 'previous',
    })
  ).toBeInstanceOf(Error)
  directory.get(opening).select('previous')
  expect(directory.existing(opening)).toBeUndefined()
  expect(Connection.current).toBe(socket)
})

it.each([true, false])(
  'reopens the selected conversation only when its project chat mounts (cloud=%s)',
  async (cloud) => {
    const { service, directory, opening, signedIn, root, registry } =
      await setup(cloud)
    const project = cloud
      ? { kind: 'cloud' as const, id: 'demo' }
      : { kind: 'local' as const, path: root }
    const view = registry.required(workspaceVisibilityService)
    onTestFinished(view.attach(createArrangement(homeComposer)))
    view.setOpen({ id: 'ttc', scope: 'project' }, true)
    const clientBefore = service.value!
    expect(directory.existing(opening)).toBeUndefined()
    await clientBefore.visit({ project, id: 'previous' })
    const original = directory.existing(opening)!
    expect(original.id.peek()).toBe('previous')
    expect(original.loadingChat.peek()).toBe(true)
    expect(await clientBefore.recent.selected(project)).toBe('previous')
    Connection.current = undefined
    signedIn.value = false
    signedIn.value = true
    const client = service.value!
    await client.drafts.loaded
    expect(client.directory).not.toBe(directory)
    expect(Connection.current).toBeUndefined()
    const chat = client.directory.get(opening)
    await vi.waitFor(() =>
      expect(Connection.current?.onmessage, chat.error.peek()).toBeTruthy()
    )
    expect(chat.id.peek()).toBe('previous')
    const restored = Connection.current!
    expect(restored.send).not.toHaveBeenCalled()
    restored.receive({ conversation_id: { conversation_id: 'previous' } })
    await vi.waitFor(() => expect(chat.loadingChat.peek()).toBe(false))
  }
)

it.each([true, false])(
  'only uses a saved cloud revision when all open text agrees with storage (dirty=%s)',
  async (dirty) => {
    const { directory, opening, editor, projects } = await setup(true)
    if (dirty) editor.dispatch({ changes: { from: 1, insert: '!' } })
    const chat = directory.get(opening)
    chat.draft.value = 'design a bracket'
    chat.send()
    projects.suspend()
    await vi.waitFor(() => expect(Connection.current?.onmessage).toBeTruthy())
    const ws = Connection.current!
    ws.receive({
      conversation_id: { conversation_id: 'chat', cloud_project_save: true },
    })
    await vi.waitFor(() =>
      expect(chat.answering.peek(), chat.error.peek()).toBe(true)
    )
    const packet = decode(ws.send.mock.calls.at(-1)![0])
    if (dirty) {
      expect(packet).toMatchObject({ current_files: { 'main.kcl': [97, 33] } })
      expect(packet).not.toHaveProperty('cloud_project')
    } else {
      expect(packet).toMatchObject({
        cloud_project: { project_id: 'cloud:demo', expected_revision: 'r1' },
      })
      expect(packet).not.toHaveProperty('current_files')
    }
    ws.receive({ end_of_stream: { whole_response: 'done' } })
    await vi.waitFor(() => expect(opening.signal.aborted).toBe(true))
  }
)

it('sends a Home prompt through the registered project Area, applies a live edit and releases the socket on sign out', async () => {
  const {
    directory,
    opening,
    projects,
    root,
    editor,
    main,
    success,
    history,
    registry,
    service,
    signedIn,
    fs,
    part,
  } = await setup()
  expect(
    directory.deliver(opening, {
      project: { kind: 'local', path: root },
      prompt: 'make a bracket $metric',
      prepared: 'make a bracket in millimeters',
    })
  ).toBeUndefined()
  projects.suspend()
  expect(opening.signal.aborted).toBe(false)
  const chat = directory.get(opening)
  await vi.waitFor(() =>
    expect(Connection.current?.onmessage, chat.error.value).toBeTruthy()
  )
  const ws = Connection.current!
  ws.receive({ conversation_id: { conversation_id: 'chat' } })
  await vi.waitFor(() =>
    expect(
      ws.send.mock.calls.some(([packet]) => typeof packet !== 'string'),
      chat.error.value
    ).toBe(true)
  )
  const packet = ws.send.mock.calls.find(
    ([data]) => typeof data !== 'string'
  )?.[0]
  expect(
    ws.send.mock.calls.some(
      ([data]) => typeof data === 'string' && data.includes('skills.create')
    )
  ).toBe(true)
  expect(decode(packet)).toMatchObject({
    content: 'make a bracket in millimeters',
    active_file: 'part.kcl',
    current_files: {
      'main.kcl': [97],
      'part.kcl': [98],
      'notes.md': [99],
      'part.step': [100],
    },
  })
  expect(chat.messages.peek().findLast((m) => m.role === 'user')?.text).toBe(
    'make a bracket $metric'
  )
  expect(decode(packet)).not.toHaveProperty(['current_files', 'private.env'])
  ws.receive({
    tool_output: {
      result: {
        type: 'edit_kcl_code',
        status_code: 200,
        outputs: { 'main.kcl': 'new' },
        zookeeper_edit_patch: {
          changed_files: [
            { status: 'modified', path: 'main.kcl' },
            { status: 'deleted', path: 'part.kcl' },
          ],
        },
      },
    },
  })
  expect(projects.resume(opening)).toBe(true)
  ws.receive({ end_of_stream: { whole_response: 'Done.' } })
  await vi.waitFor(() => expect(chat.busy.value).toBe(false))
  expect(success).toHaveBeenCalledExactlyOnceWith(
    'Zookeeper finished a prompt in demo.',
    { toast: false, push: { desktop: { title: 'Zookeeper', body: 'Done.' } } }
  )
  expect(await opening.files.read('part.kcl')).toBe('b')
  expect(editor.contents.peek()).toBe('new')
  expect(await history.run('undo')).toBe(true)
  expect(editor.contents.peek()).toBe('a')
  const view = registry.required(workspaceVisibilityService)
  const detach = view.attach(createArrangement(homeComposer))
  const shortcut = registry
    .required(zookeeperQuickPromptService)
    .forProject(opening)
  expect(shortcut).toBeDefined()
  chat.draft.value = 'unsent question'
  expect(shortcut?.ask('Manufacturing help')).toBeInstanceOf(Error)
  expect(
    shortcut?.ask({
      instructions: 'Convert',
      files: [new File(['part'], 'part.step')],
    })
  ).toBeInstanceOf(Error)
  expect(attachments(chat.draft).value).toEqual([])
  expect(view.isOpen('ttc')).toBe(true)
  expect(chat.draft.value).toBe('unsent question')
  detach()
  expect(shortcut?.reveal()).toBeInstanceOf(Error)
  // The reference was resolved on old text. Project Sources must supply the
  // new text for both the selection and the outgoing follow-up.
  const captures: number[][] = []
  chat.draft.value = 'finish in background'
  chat.send(main, [
    async (source) => {
      captures.push(source.current_files['main.kcl'])
      if (captures.length === 1)
        editor.dispatch({ changes: { from: 1, insert: '!' } })
      return []
    },
  ])
  projects.suspend()
  expect(opening.signal.aborted).toBe(false)
  await vi.waitFor(() => expect(chat.answering.value).toBe(true))
  expect(captures).toEqual([[97], [97, 33]])
  expect(decode(ws.send.mock.calls.at(-1)![0])).toMatchObject({
    current_files: { 'main.kcl': [97, 33] },
  })
  ws.receive({
    tool_output: {
      result: {
        type: 'edit_kcl_code',
        status_code: 200,
        outputs: { 'part.kcl': 'background' },
        zookeeper_edit_patch: {
          changed_files: [{ status: 'modified', path: 'part.kcl' }],
        },
      },
    },
  })
  ws.receive({ end_of_stream: { whole_response: 'Done.' } })
  await vi.waitFor(() => expect(opening.signal.aborted).toBe(true))
  expect(chat.error.value).toBe('')
  expect(new TextDecoder().decode(await fs.readFile(part))).toBe('background')
  signedIn.value = false
  expect(service.value).toBeUndefined()
  expect(ws.close).toHaveBeenCalledOnce()
})

it('only sends credentials when challenged and never replays a prompt on reconnect', async () => {
  const { directory, opening } = await setup()
  const chat = directory.get(opening)
  chat.draft.value = 'design a bracket'
  chat.send()
  await vi.waitFor(() => expect(Connection.current?.onmessage).toBeTruthy())
  const first = Connection.current!
  const ready = { conversation_id: { conversation_id: 'chat' } }
  const challenge = {
    error: {
      detail:
        'Please send `{ headers: { Authorization: "Bearer <token>" } }` over this websocket.',
    },
  }
  expect(first.send).not.toHaveBeenCalled()
  first.receive(ready)
  first.receive(challenge)
  await vi.waitFor(() => expect(chat.answering.peek()).toBe(true))
  expect(
    first.send.mock.calls.filter(([frame]) => typeof frame !== 'string')
  ).toHaveLength(1)
  expect(
    first.send.mock.calls.some(
      ([frame]) =>
        typeof frame === 'string' && JSON.parse(frame).type === 'headers'
    )
  ).toBe(false)
  first.receive({ error: { detail: 'Connection interrupted' } })
  await vi.waitFor(() => expect(chat.busy.peek()).toBe(false))
  chat.reconnect()
  await vi.waitFor(() => {
    expect(Connection.current).not.toBe(first)
    expect(Connection.current?.onmessage).toBeTruthy()
  })
  const second = Connection.current!
  expect(second.send).not.toHaveBeenCalled()
  second.receive(challenge)
  second.receive(challenge)
  expect(second.send).toHaveBeenCalledTimes(1)
  expect(JSON.parse(second.send.mock.calls[0][0])).toEqual({
    type: 'headers',
    headers: { Authorization: 'Bearer test' },
  })
  second.receive(ready)
  expect(chat.error.peek()).toBe('')
  expect(
    second.send.mock.calls.every(([frame]) => typeof frame === 'string')
  ).toBe(true)
})

it('offers a fix for a current diagnostic and ignores a resolved error', async () => {
  const severity = signal<'warning' | 'error'>('warning')
  const { directory, opening, editor, registry } = await setup(
    false,
    contribute(diagnosticSources, () => ({
      kind: 'language' as const,
      read: () => [
        { from: 0, to: 1, severity: severity.value, message: 'Missing sketch' },
      ],
    }))
  )
  const detach = registry
    .required(workspaceVisibilityService)
    .attach(createArrangement(homeComposer))
  onTestFinished(detach)
  const chat = directory.get(opening)
  const active = {
    editor,
    id: Symbol(),
    element: signal(undefined),
    codeView: signal(undefined),
  }
  const action = () =>
    registry
      .get(projectBehaviorsFacet)
      .find((x) => x.id === 'zookeeper.fixError')
      ?.forProject(opening, chat, active)
  expect(action()).toBeUndefined()
  severity.value = 'error'
  const offer = action()
  expect(offer?.suggestion).toBeDefined()
  severity.value = 'warning'
  offer?.run()
  expect(chat.draft.peek()).toBe('')
  expect(chat.busy.peek()).toBe(false)
  expect(action()).toBeUndefined()
})

it('keeps conversion in the menu but only suggests a STEP from this opening', async () => {
  const { directory, opening, editor, registry, root, projects } = await setup(
    false,
    stepConversion
  )
  const chat = directory.get(opening)
  const src = signal(editor.src.value)
  const active = {
    editor: { ...editor, src },
    id: Symbol(),
    element: signal(undefined),
    codeView: signal(undefined),
  }
  const action = () =>
    registry
      .get(projectBehaviorsFacet)
      .find((x) => x.id === 'step.convert')
      ?.forProject(opening, chat, active)
  expect(action()?.run).toBeTypeOf('function')
  expect(action()?.suggestion).toBeUndefined()
  src.value = root + '/part.step'
  expect(action()?.suggestion?.target).toBe('part.step')
  src.value = root + '/../other/gear.stp'
  expect(action()?.suggestion).toBeUndefined()
  projects.suspend()
  expect(action()).toBeUndefined()
})

it('rejects a local chat addressed to the cache path of an open cloud project', async () => {
  const { directory, root, opening } = await setup(true)
  const issue = directory.deliver(opening, {
    project: { kind: 'local', path: root },
    id: 'local-chat',
  })
  expect(issue).toBeInstanceOf(Error)
  expect(directory.existing(opening)).toBeUndefined()
})
