import { signal } from '@preact/signals-core'
import { createEditorDocument } from '@src/lib/editors/document'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { createProjectHistory } from '@src/lib/projectSession/next/history'
import { openingEdits } from '@src/lib/zookeeper/openingEdits'
import type { ZookeeperManagerActor } from '@src/lib/zookeeper/zookeeperManagerMachine'
import { posix } from '@chainner/node-path'
import type { KclManager } from '@src/lang/KclManager'
import type { Project } from '@src/lib/project'
import {
  ZookeeperFileRequestProcessor,
  type ZookeeperNewFileRequest,
} from '@src/lib/zookeeper/registry/legacy/ZookeeperFileRequestProcessor'
import { ZookeeperEditPatchHistory } from '@src/lib/zookeeper/registry/legacy/ZookeeperEditPatchHistory'
import { afterEach, describe, expect, it, vi } from 'vitest'
import toast from 'react-hot-toast'
import {
  EditReceipts,
  EditWarnings,
} from '@src/lib/zookeeper/registry/editReceipts'

vi.mock('@src/lib/fs-zds', () => ({ default: posix }))
vi.mock('@src/lib/wasm_lib_wrapper', () => ({}))

const processors: ZookeeperFileRequestProcessor[] = []
const gates: ReturnType<typeof Promise.withResolvers<undefined>>[] = []
const gate = () => {
  const value = Promise.withResolvers<undefined>()
  gates.push(value)
  return value
}
afterEach(async () => {
  for (const value of gates.splice(0)) value.resolve(undefined)
  await Promise.all(
    processors.splice(0).map((processor) => processor.dispose())
  )
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function setupProcessor(
  storage: 'local' | 'cloud',
  withModel = true,
  operations?: ReturnType<typeof openingEdits>,
  documentHistory?: ZookeeperEditPatchHistory
) {
  const project = {
    name: 'demo',
    path: '/workspace/demo',
    default_file: '/workspace/demo/main.kcl',
    cloudProjectId: storage === 'cloud' ? 'remote' : undefined,
  } as Project
  const state = {
    project,
    editorCurrent: true,
    sessionCurrent: true,
    background: false,
  }
  const editor = {
    code: 'initial',
    path: '/workspace/demo/main.kcl',
    applyProjectCode: vi.fn((code: string) => {
      editor.code = code
    }),
    hasUnsavedLocalChanges: vi.fn(() => false),
    clearModelSelection: vi.fn(),
    refreshAfterEdit: vi.fn(() => 'scheduled'),
    holds: 0,
    deferFileReload() {
      this.holds++
      return () => {
        this.holds--
      }
    },
  }
  const applyEdits = vi.fn(
    async (
      _root: string,
      _edits: readonly { path: string; contents: unknown }[],
      _progress?: (value: { written: number; total: number }) => void
    ) => {}
  )
  const history = {
    begin: vi.fn(async () => {}),
    complete: vi.fn(async () => {}),
    cancel: vi.fn(),
    reserve: vi.fn(),
  }
  const session = {
    refreshProject: vi.fn(async () => undefined),
    openFile: vi.fn(async (_path: string) => {}),
  }
  const onApplied = vi.fn()
  const reveal = vi.fn()
  const editReceipts = new EditReceipts()
  const processor = new ZookeeperFileRequestProcessor({
    editReceipts,
    getProject: () => state.project,
    isEditorCurrent: () => state.editorCurrent,
    isBackground: () => state.background,
    isSessionCurrent: () => state.sessionCurrent,
    kclManager: withModel ? (editor as unknown as KclManager) : undefined,
    history: withModel
      ? (history as unknown as ZookeeperEditPatchHistory)
      : documentHistory,
    projectOperations: operations ?? { applyEdits },
    session: withModel ? session : { refreshProject: session.refreshProject },
    onEditApplied: onApplied,
    prepareModelReveal: () => reveal,
  })
  processors.push(processor)
  const requestFor = (
    id: number,
    options: {
      files?: Record<string, string>
      deleted?: string[]
      activePath?: string
      patch?: boolean
      modified?: boolean
    } = {}
  ) => {
    const files = options.files ?? { 'main.kcl': `edit-${id}` }
    const request: ZookeeperNewFileRequest = {
      orderedId: id,
      exchangeId: id,
      projectNameCurrentlyOpened: 'demo',
      fileFocusedOnInEditor: {
        path: options.activePath ?? '/workspace/demo/main.kcl',
        name: 'main.kcl',
        children: null,
      },
      toolOutput: {
        type: 'edit_kcl_code',
        status_code: 200,
        outputs: files,
        ...(options.patch === false
          ? {}
          : {
              zookeeper_edit_patch: {
                run_id: `run-${id}`,
                changed_files: [
                  ...Object.keys(files).map((path) =>
                    options.modified
                      ? { path, status: 'modified' as const, diff: '' }
                      : {
                          path,
                          status: 'created' as const,
                          contents: files[path],
                        }
                  ),
                  ...(options.deleted ?? []).map((path) => ({
                    path,
                    status: 'deleted' as const,
                    previous_contents: 'previous',
                  })),
                ],
              },
            }),
      },
    }
    return request
  }
  const enqueue = (id: number, options?: Parameters<typeof requestFor>[1]) => {
    const request = requestFor(id, options)
    processor.enqueue(request, () => onApplied(request.toolOutput))
  }
  const receive = (
    id: number,
    toolOutput: unknown = requestFor(id).toolOutput,
    recovery?: {
      name: string
      liveId?: string
      fresh?: boolean
      submitted?: boolean
    }
  ) => {
    const request = {
      type: 'user',
      content: 'Edit',
      correlation_id: 'prompt',
      project_name: recovery?.name,
    }
    const response = { tool_output: { result: toolOutput } }
    const snapshot = {
      context: {
        conversationId: 'demo-chat',
        lastMessageId: id,
        lastMessageType: recovery ? undefined : 'tool_output',
        projectNameCurrentlyOpened: recovery?.fresh ? undefined : 'demo',
        submittedFiles: recovery?.submitted
          ? {
              requestId: 'prompt',
              projectId: 'local:/workspace/demo',
              files: {},
            }
          : undefined,
        replayedEdits: recovery
          ? [
              { request: { ...request, project_id: recovery.liveId } },
              { response },
            ]
          : undefined,
        conversation: { exchanges: [{ request, responses: [response] }] },
      },
    } as unknown as ReturnType<ZookeeperManagerActor['getSnapshot']>
    processor.handleActorSnapshot(snapshot)
    return snapshot
  }
  const idle = () =>
    vi.waitFor(() => expect(processor.hasPendingRequests).toBe(false))
  return {
    processor,
    editReceipts,
    state,
    editor,
    applyEdits,
    history,
    session,
    onApplied,
    reveal,
    enqueue,
    requestFor,
    receive,
    idle,
  }
}

it('leaves a cloud project alone when an edit arrives after a newer save', async () => {
  const s = setupProcessor('cloud')
  s.editor.code = 'width = 42'
  s.receive(1)
  s.enqueue(2, { files: {}, deleted: ['side.kcl'] })
  await s.idle()
  expect(s.editor.code).toBe('width = 42')
  expect(s.applyEdits).not.toHaveBeenCalled()
  expect(s.session.refreshProject).not.toHaveBeenCalled()
  expect(s.history.reserve).not.toHaveBeenCalled()
  expect(s.editor.clearModelSelection).not.toHaveBeenCalled()
  expect(s.onApplied).not.toHaveBeenCalled()
})

it('reveals only committed writes to the current cloud project without applying them locally', () => {
  const s = setupProcessor('cloud')
  const result = {
    type: 'project_write_file',
    project_id: 'cloud:remote',
    ok: true,
    output: {
      id: 'remote',
      path: 'main.kcl',
      contents: 'width = 1',
      encoding: 'utf-8',
    },
  }
  s.receive(1, { ...result, ok: false })
  s.receive(2, { ...result, project_id: 'cloud:other' })
  s.receive(3, {
    ...result,
    output: { ...result.output, path: '../other.kcl' },
  })
  expect(s.reveal).not.toHaveBeenCalled()
  const snapshot = s.receive(4, result)
  s.processor.handleActorSnapshot(snapshot)
  expect(s.reveal).toHaveBeenCalledExactlyOnceWith([
    { path: '/workspace/demo/main.kcl', contents: 'width = 1' },
  ])
  expect(s.applyEdits).not.toHaveBeenCalled()
})

describe('local project edits', () => {
  const setup = () => setupProcessor('local')

  it.for([
    { name: 'other', save: false },
    { name: 'demo', save: false },
    { name: 'demo', liveId: 'local:/workspace/demo', fresh: true, save: true },
    { name: 'demo', submitted: true, fresh: true, save: true },
    { name: 'other', submitted: true, save: false },
  ])(
    'checks ownership of a recovered creation without a replay project ID (%j)',
    async (scenario) => {
      const s = setup()
      const notice = vi.spyOn(toast, 'error').mockReturnValue('error')
      s.receive(
        1,
        s.requestFor(1, { files: { 'part.kcl': 'width = 6' } }).toolOutput,
        scenario
      )
      await s.idle()
      expect(s.processor.awaitingEditHistory).toBe(false)
      expect(s.applyEdits).toHaveBeenCalledTimes(scenario.save ? 1 : 0)
      if (scenario.save) {
        expect(s.applyEdits.mock.calls[0][1][0].path).toBe(
          '/workspace/demo/part.kcl'
        )
        expect(notice).not.toHaveBeenCalled()
      } else {
        expect(
          s.editReceipts.warnings.forChat('/workspace/demo', 'demo-chat')
        ).toBeDefined()
      }
    }
  )

  it('keeps a missing baseline warning with the chat across project openings', async () => {
    const s = setup()
    s.state.background = true
    const notice = vi.spyOn(toast, 'error').mockReturnValue('error')
    s.receive(1, s.requestFor(1, { modified: true }).toolOutput)
    await s.idle()
    expect(s.applyEdits).not.toHaveBeenCalled()
    expect(notice).toHaveBeenCalledWith(
      expect.stringContaining('Could not verify the original file in demo')
    )
    const { path } = s.state.project
    const returned = new EditReceipts(s.editReceipts.warnings)
    expect(returned.warnings.forChat(path, 'demo-chat')).toBeDefined()
    expect(returned.warnings.forChat('/other', 'demo-chat')).toBeUndefined()
    expect(returned.warnings.forChat(path, 'other-chat')).toBeUndefined()
    expect(returned.paths.size).toBe(0)
  })

  it('clears only the matching failure on a successful retry', () => {
    const warnings = new EditWarnings()
    const chat = () => warnings.forChat('/demo', 'chat')
    warnings.record('/demo', 'chat', 'first')
    warnings.record('/demo', 'chat', 'second')
    warnings.saved('/demo', 'chat', 'first')
    expect(chat()).toBeDefined()
    warnings.saved('/demo', 'chat', 'second')
    expect(chat()).toBeUndefined()
    warnings.record('/demo', 'chat')
    warnings.saved('/demo', 'chat', 'first')
    expect(chat()).toBeDefined()
    chat()?.()
    expect(chat()).toBeUndefined()
  })

  it('names the background project when a write fails and clears the error after a successful retry', async () => {
    const s = setup()
    s.state.background = true
    s.state.project = { ...s.state.project, title: 'Jaw assembly' }
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const notice = vi.spyOn(toast, 'error').mockReturnValue('write-error')
    const dismiss = vi.spyOn(toast, 'dismiss').mockImplementation(() => {})
    s.applyEdits.mockRejectedValueOnce(new Error('Disk full'))
    const change = s.requestFor(1).toolOutput
    s.receive(1, change)
    await s.idle()
    expect(notice).toHaveBeenCalledExactlyOnceWith(
      "Zookeeper couldn't save all changes to Jaw assembly. Check the project files and try again.",
      expect.objectContaining({ id: expect.any(String) })
    )
    expect(s.onApplied).not.toHaveBeenCalled()
    expect(dismiss).not.toHaveBeenCalled()
    s.receive(2, change)
    await s.idle()
    expect(s.onApplied).toHaveBeenCalledOnce()
    expect(dismiss).toHaveBeenCalledWith(notice.mock.calls[0][1]?.id)
  })

  it('lets a failed write retry once when its receipt is redelivered', async () => {
    const s = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    s.applyEdits.mockRejectedValueOnce(new Error('Write unavailable'))
    const change = s.requestFor(1).toolOutput
    s.receive(1, change)
    await s.idle()
    expect(s.onApplied).not.toHaveBeenCalled()
    s.receive(2, change)
    await s.idle()
    s.receive(3, change)
    await s.idle()
    expect(s.applyEdits).toHaveBeenCalledTimes(2)
    expect(s.onApplied).toHaveBeenCalledOnce()
  })

  it('applies streamed content once even when actor snapshots repeat', async () => {
    const s = setup()
    let codeAtHistoryCommit: string | undefined
    s.history.complete.mockImplementationOnce(async () => {
      codeAtHistoryCommit = s.editor.code
    })
    const snapshot = s.receive(1)
    s.processor.handleActorSnapshot(snapshot)
    await s.idle()
    s.processor.handleActorSnapshot(snapshot)
    expect(s.applyEdits).toHaveBeenCalledOnce()
    expect(s.applyEdits.mock.calls[0][1]).toEqual([
      {
        path: '/workspace/demo/main.kcl',
        contents: 'edit-1',
        expectedContents: [null],
      },
    ])
    expect(codeAtHistoryCommit).toBe('edit-1')
    expect(s.editor.code).toBe('edit-1')
    expect(s.onApplied).toHaveBeenCalledOnce()
  })

  it('publishes the model only after the edit and project refresh succeed', async () => {
    const s = setup()
    const refreshed = gate()
    const reveal = vi.fn()
    s.session.refreshProject.mockImplementationOnce(() => refreshed.promise)
    s.processor.enqueue({ ...s.requestFor(1), reveal }, s.onApplied)
    await vi.waitFor(() =>
      expect(s.session.refreshProject).toHaveBeenCalledOnce()
    )
    expect(reveal).not.toHaveBeenCalled()
    refreshed.resolve(undefined)
    await s.idle()
    expect(reveal).toHaveBeenCalledExactlyOnceWith([
      { path: '/workspace/demo/main.kcl', contents: 'edit-1' },
    ])

    s.applyEdits.mockRejectedValueOnce(new Error('Write failed'))
    const failed = vi.fn()
    s.processor.enqueue({ ...s.requestFor(2), reveal: failed }, s.onApplied)
    await s.idle()
    expect(failed).not.toHaveBeenCalled()
  })

  it('leaves the selection and files alone for text_to_cad', async () => {
    const s = setup()
    s.receive(1, {
      type: 'text_to_cad',
      status_code: 200,
      outputs: { 'main.kcl': 'width = 1' },
    })
    await s.idle()
    expect(s.applyEdits).not.toHaveBeenCalled()
    expect(s.editor.clearModelSelection).not.toHaveBeenCalled()
    expect(s.onApplied).not.toHaveBeenCalled()
  })

  it.each([{ status_code: 500 }, { error: 'Edit failed' }])(
    'ignores the patch in a failed local edit (%o)',
    async (failure) => {
      const s = setup()
      s.receive(1, { ...s.requestFor(1).toolOutput, ...failure })
      await s.idle()
      expect(s.applyEdits).not.toHaveBeenCalled()
      expect(s.editor.clearModelSelection).not.toHaveBeenCalled()
      expect(s.onApplied).not.toHaveBeenCalled()
    }
  )

  it('does not reapply a local edit when chat history loads', async () => {
    const s = setup()
    const snapshot = s.receive(1)
    await s.idle()
    s.processor.handleActorSnapshot({
      ...snapshot,
      context: {
        ...snapshot.context,
        lastMessageId: undefined,
        lastMessageType: undefined,
      },
    })
    await s.idle()
    expect(s.applyEdits).toHaveBeenCalledOnce()
    expect(s.onApplied).toHaveBeenCalledOnce()
  })

  it('cancels an uncommitted local edit if the project becomes cloud-backed', async () => {
    const s = setup()
    const writing = gate()
    s.history.begin.mockImplementationOnce(() => writing.promise)
    s.receive(1)
    await vi.waitFor(() => expect(s.history.begin).toHaveBeenCalledOnce())
    s.state.project = { ...s.state.project, cloudProjectId: 'remote' }
    writing.resolve(undefined)
    await s.idle()
    expect(s.applyEdits).not.toHaveBeenCalled()
    expect(s.history.cancel).toHaveBeenCalledOnce()
    expect(s.onApplied).not.toHaveBeenCalled()
  })

  it.each([
    'cloud_project_saved',
    'project_write_file',
    'project_mkdir',
    'project_rm',
    'project_cp',
    'project_mv',
  ])('ignores %s results for local files', async (type) => {
    const s = setup()
    s.receive(1, {
      type,
      call_id: 'modern-1',
      ok: true,
      project_id: 'cloud:remote',
      output: { id: 'remote', revision: '2' },
    })
    await s.idle()
    expect(s.applyEdits).not.toHaveBeenCalled()
    expect(s.history.reserve).not.toHaveBeenCalled()
    expect(s.editor.code).toBe('initial')
    expect(s.editor.clearModelSelection).not.toHaveBeenCalled()
    expect(s.onApplied).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    'waits for a seven-second write before processing the next legacy edit (failure: %s)',
    async (fail) => {
      const s = setup()
      const written = gate()
      s.applyEdits.mockImplementationOnce(async () => {
        await written.promise
        if (fail) throw new Error('Write unavailable')
      })
      vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.useFakeTimers()
      s.receive(1)
      s.receive(2)
      await vi.advanceTimersByTimeAsync(7_000)
      expect(s.processor.hasPendingRequests).toBe(true)
      expect(s.applyEdits).toHaveBeenCalledOnce()
      expect(s.onApplied).not.toHaveBeenCalled()
      written.resolve(undefined)
      await s.idle()
      expect(
        s.applyEdits.mock.calls.map(([, edits]) => edits[0].contents)
      ).toEqual(['edit-1', 'edit-2'])
      expect(s.onApplied).toHaveBeenCalledTimes(fail ? 1 : 2)
    }
  )

  it('applies creates before deletions and protects the project entrypoint', async () => {
    const s = setup()
    s.enqueue(1, {
      files: { 'nested/new.kcl': 'new' },
      deleted: ['obsolete.kcl', 'main.kcl'],
    })
    await s.idle()
    expect(s.applyEdits).toHaveBeenCalledWith(
      '/workspace/demo',
      [
        { path: '/workspace/demo/nested/new.kcl', contents: 'new' },
        { path: '/workspace/demo/obsolete.kcl', contents: null },
      ],
      expect.any(Function)
    )
    expect(s.onApplied).toHaveBeenCalledOnce()
  })

  it('publishes the edit before refresh and skips rendering if the editor detaches', async () => {
    const s = setup()
    const refreshed = gate()
    s.session.refreshProject.mockImplementationOnce(async () => {
      await refreshed.promise
      return undefined
    })
    s.enqueue(1)
    await vi.waitFor(() =>
      expect(s.session.refreshProject).toHaveBeenCalledOnce()
    )
    expect(s.editor.applyProjectCode).toHaveBeenCalledWith('edit-1', 'grouped')
    s.state.background = true
    s.state.editorCurrent = false
    refreshed.resolve(undefined)
    await s.idle()
    expect(s.applyEdits).toHaveBeenCalledOnce()
    expect(s.onApplied).toHaveBeenCalledOnce()
    expect(s.editor.applyProjectCode).toHaveBeenCalledOnce()
    expect(s.editor.refreshAfterEdit).not.toHaveBeenCalled()
    expect(s.editor.holds).toBe(0)
  })

  it('serializes writes, history completion and tree refresh before starting another edit', async () => {
    const s = setup()
    const written = gate()
    const historyDone = gate()
    const refreshed = gate()
    s.applyEdits.mockImplementationOnce(() => written.promise)
    s.history.complete.mockImplementationOnce(() => historyDone.promise)
    s.session.refreshProject.mockImplementationOnce(async () => {
      await refreshed.promise
      return undefined
    })
    s.enqueue(1)
    s.enqueue(2)
    await vi.waitFor(() => expect(s.applyEdits).toHaveBeenCalledOnce())
    expect(s.history.complete).not.toHaveBeenCalled()
    written.resolve(undefined)
    await vi.waitFor(() => expect(s.history.complete).toHaveBeenCalledOnce())
    expect(s.applyEdits).toHaveBeenCalledOnce()
    historyDone.resolve(undefined)
    await vi.waitFor(() =>
      expect(s.session.refreshProject).toHaveBeenCalledOnce()
    )
    expect(s.onApplied).not.toHaveBeenCalled()
    refreshed.resolve(undefined)
    await s.idle()
    expect(s.applyEdits).toHaveBeenCalledTimes(2)
    expect(s.onApplied).toHaveBeenCalledTimes(2)
  })

  it('orders waiting edits without interrupting the active write', async () => {
    const s = setup()
    const writing = gate()
    s.applyEdits.mockImplementationOnce(() => writing.promise)
    s.enqueue(1)
    await vi.waitFor(() => expect(s.applyEdits).toHaveBeenCalledOnce())
    s.enqueue(3)
    s.enqueue(2)
    writing.resolve(undefined)
    await s.idle()
    expect(
      s.applyEdits.mock.calls.map(([, edits]) => edits[0].contents)
    ).toEqual(['edit-1', 'edit-2', 'edit-3'])
  })

  it('counts writes across queued batches until their promises complete', async () => {
    const s = setup()
    const writing = gate()
    s.applyEdits.mockImplementationOnce(async (_root, _edits, progress) => {
      progress?.({ written: 1, total: 1 })
      await writing.promise
    })
    s.enqueue(1)
    s.enqueue(2)
    await vi.waitFor(() =>
      expect(s.processor.fileWriteProgress.value).toEqual({
        written: 1,
        total: 2,
      })
    )
    expect(s.processor.hasPendingRequests).toBe(true)
    writing.resolve(undefined)
    await s.idle()
    expect(s.processor.fileWriteProgress.value).toBeUndefined()
  })

  it.each(['write', 'history', 'refresh'] as const)(
    'rejects failed %s completion without acknowledging the edit, then accepts later work',
    async (stage) => {
      const s = setup()
      const notice = vi.spyOn(toast, 'error').mockReturnValue('write-error')
      const fail = new Error('Failure')
      if (stage === 'write') s.applyEdits.mockRejectedValueOnce(fail)
      if (stage === 'history') s.history.complete.mockRejectedValueOnce(fail)
      if (stage === 'refresh')
        s.session.refreshProject.mockRejectedValueOnce(fail)
      s.enqueue(1)
      s.enqueue(2)
      await s.idle()
      expect(s.onApplied).toHaveBeenCalledOnce()
      expect(s.history.cancel).toHaveBeenCalledWith({ exchangeId: 1 })
      expect(s.editor.holds).toBe(0)
      expect(notice).toHaveBeenCalledTimes(stage === 'write' ? 1 : 0)
    }
  )

  it('drops a reset edit that has not started writing', async () => {
    const s = setup()
    const preparing = gate()
    s.history.begin.mockImplementationOnce(() => preparing.promise)
    s.enqueue(1)
    await vi.waitFor(() => expect(s.history.begin).toHaveBeenCalledOnce())
    const reset = s.processor.reset()
    preparing.resolve(undefined)
    await reset
    expect(s.applyEdits).not.toHaveBeenCalled()
    expect(s.onApplied).not.toHaveBeenCalled()
  })

  it.each(['refresh failed', 'reset', 'dispose'] as const)(
    'renders a persisted edit even when project refresh is interrupted (%s)',
    async (reason) => {
      const s = setup()
      const refreshing = gate()
      s.session.refreshProject.mockImplementationOnce(async () => {
        await refreshing.promise
        if (reason === 'refresh failed') {
          throw new Error('Could not read project tree')
        }
        return undefined
      })
      s.enqueue(1)
      await vi.waitFor(() =>
        expect(s.session.refreshProject).toHaveBeenCalled()
      )
      expect(s.editor.code).toBe('edit-1')
      if (reason !== 'refresh failed') {
        void s.processor[reason]()
      }
      refreshing.resolve(undefined)
      await s.idle()
      expect(s.editor.refreshAfterEdit).toHaveBeenCalled()
      expect(s.onApplied).not.toHaveBeenCalled()
    }
  )

  it('renders the new entrypoint once its updated imports are available', async () => {
    const s = setup()
    const refreshed = gate()
    s.session.refreshProject.mockImplementationOnce(() => refreshed.promise)
    s.enqueue(1, {
      files: {
        'main.kcl': 'import part from "part.kcl"',
        'part.kcl': 'size = 2',
      },
    })
    await vi.waitFor(() => expect(s.session.refreshProject).toHaveBeenCalled())
    expect(s.editor.refreshAfterEdit).not.toHaveBeenCalled()
    refreshed.resolve(undefined)
    await s.idle()
    expect(s.editor.refreshAfterEdit).toHaveBeenCalledOnce()
  })

  it('does not render the previous project after switching during refresh', async () => {
    const s = setup()
    s.session.refreshProject.mockImplementationOnce(async () => {
      s.state.project = { ...s.state.project, path: '/workspace/replacement' }
      return undefined
    })
    s.enqueue(1)
    await s.idle()
    expect(s.editor.refreshAfterEdit).not.toHaveBeenCalled()
    expect(s.onApplied).not.toHaveBeenCalled()
  })

  it.each(['reset', 'dispose'] as const)(
    'drains an already-started write and its history on %s without updating a stale UI',
    async (action) => {
      const s = setup()
      const writing = gate()
      s.applyEdits.mockImplementationOnce(() => writing.promise)
      s.enqueue(1)
      await vi.waitFor(() => expect(s.applyEdits).toHaveBeenCalledOnce())
      const stopped = vi.fn()
      const disposal = s.processor[action]().then(stopped)
      await Promise.resolve()
      expect(stopped).not.toHaveBeenCalled()
      writing.resolve(undefined)
      await disposal
      expect(s.history.complete).toHaveBeenCalledOnce()
      expect(s.session.refreshProject).not.toHaveBeenCalled()
      expect(s.editor.code).toBe('initial')
      expect(s.editor.refreshAfterEdit).not.toHaveBeenCalled()
      expect(s.onApplied).not.toHaveBeenCalled()
    }
  )

  it('reset waits for previous work without waiting for newly queued edits', async () => {
    const s = setup()
    const old = gate()
    const next = gate()
    s.applyEdits
      .mockImplementationOnce(() => old.promise)
      .mockImplementationOnce(() => next.promise)
    s.enqueue(1)
    await vi.waitFor(() => expect(s.applyEdits).toHaveBeenCalledOnce())
    const reset = s.processor.reset()
    s.enqueue(2)
    old.resolve(undefined)
    await reset
    await vi.waitFor(() => expect(s.applyEdits).toHaveBeenCalledTimes(2))
    expect(s.processor.hasPendingRequests).toBe(true)
    next.resolve(undefined)
    await s.idle()
    expect(s.onApplied).toHaveBeenCalledOnce()
  })

  it.each(['project', 'editor', 'session'] as const)(
    'does not update stale UI after a dispatched write against a replaced %s',
    async (changed) => {
      const s = setup()
      const writing = gate()
      s.applyEdits.mockImplementationOnce(() => writing.promise)
      s.enqueue(1)
      await vi.waitFor(() => expect(s.applyEdits).toHaveBeenCalledOnce())
      if (changed === 'project')
        s.state.project = { ...s.state.project, path: '/workspace/other' }
      else if (changed === 'editor') s.state.editorCurrent = false
      else s.state.sessionCurrent = false
      writing.resolve(undefined)
      await s.idle()
      // Persisted writes still finish their undo history if the editor remains current.
      expect(s.history.complete).toHaveBeenCalledTimes(
        changed === 'session' ? 1 : 0
      )
      expect(s.session.refreshProject).not.toHaveBeenCalled()
      expect(s.onApplied).not.toHaveBeenCalled()
      expect(s.session.openFile).not.toHaveBeenCalled()
      expect(s.editor.code).toBe('initial')
      expect(s.editor.refreshAfterEdit).not.toHaveBeenCalled()
      expect(s.applyEdits.mock.calls[0][0]).toBe('/workspace/demo')
    }
  )

  it('ignores stale progress after resetting the conversation', async () => {
    const s = setup()
    const old = gate()
    const next = gate()
    let progress:
      | ((value: { written: number; total: number }) => void)
      | undefined
    s.applyEdits
      .mockImplementationOnce(async (_root, _edits, callback) => {
        progress = callback
        await old.promise
      })
      .mockImplementationOnce(() => next.promise)
    s.enqueue(1)
    await vi.waitFor(() => expect(s.applyEdits).toHaveBeenCalledOnce())
    const reset = s.processor.reset()
    s.enqueue(2)
    old.resolve(undefined)
    await reset
    await vi.waitFor(() => expect(s.applyEdits).toHaveBeenCalledTimes(2))
    progress?.({ written: 1, total: 1 })
    expect(s.processor.fileWriteProgress.value).toEqual({
      written: 0,
      total: 1,
    })
    next.resolve(undefined)
    await s.idle()
  })

  it('applies KCL edits from a turn that started on Markdown without opening a Modeling view', async () => {
    const s = setupProcessor('local', false)
    s.enqueue(1, {
      files: { 'part.kcl': 'part = 42' },
      activePath: '/workspace/demo/notes.md',
    })
    await s.idle()
    expect(s.applyEdits).toHaveBeenCalledWith(
      '/workspace/demo',
      [{ path: '/workspace/demo/part.kcl', contents: 'part = 42' }],
      expect.any(Function)
    )
    expect(s.session.refreshProject).toHaveBeenCalledOnce()
    expect(s.onApplied).toHaveBeenCalledOnce()
    expect(s.session.openFile).not.toHaveBeenCalled()
  })

  it('opens the default file after deleting the active file and awaits navigation', async () => {
    const s = setup()
    const opened = gate()
    s.editor.path = '/workspace/demo/part.kcl'
    s.session.openFile.mockImplementationOnce(() => opened.promise)
    s.enqueue(1, {
      files: {},
      deleted: ['part.kcl'],
      activePath: '/workspace/demo/part.kcl',
    })
    await vi.waitFor(() =>
      expect(s.session.openFile).toHaveBeenCalledWith(
        '/workspace/demo/main.kcl',
        { projectPath: '/workspace/demo' }
      )
    )
    expect(s.onApplied).not.toHaveBeenCalled()
    opened.resolve(undefined)
    await s.idle()
    expect(s.onApplied).toHaveBeenCalledOnce()
  })

  it('does not overwrite an editor that changed files while a write was pending', async () => {
    const s = setup()
    const writing = gate()
    s.applyEdits.mockImplementationOnce(() => writing.promise)
    s.enqueue(1)
    await vi.waitFor(() => expect(s.applyEdits).toHaveBeenCalledOnce())
    s.editor.path = '/workspace/demo/other.kcl'
    writing.resolve(undefined)
    await s.idle()
    expect(s.editor.code).toBe('initial')
    expect(s.session.openFile).not.toHaveBeenCalled()
  })

  it('never renders a deleted file selected during a write', async () => {
    const s = setup()
    s.applyEdits.mockImplementationOnce(async () => {
      s.editor.path = '/workspace/demo/part.kcl'
    })
    s.enqueue(1, { files: {}, deleted: ['part.kcl'] })
    await s.idle()
    expect(s.session.openFile).toHaveBeenCalledWith(
      '/workspace/demo/main.kcl',
      {
        projectPath: '/workspace/demo',
      }
    )
    expect(s.editor.refreshAfterEdit).not.toHaveBeenCalled()
  })

  it('renders the edited file selected during a write, even when the prompt was sent from another file', async () => {
    const s = setup()
    const writing = gate()
    s.applyEdits.mockImplementationOnce(() => writing.promise)
    s.enqueue(1, { files: { 'main.kcl': 'main = 1', 'part.kcl': 'part = 2' } })
    await vi.waitFor(() => expect(s.applyEdits).toHaveBeenCalledOnce())
    s.editor.path = '/workspace/demo/part.kcl'
    writing.resolve(undefined)
    await s.idle()
    expect(s.editor.code).toBe('part = 2')
    expect(s.editor.refreshAfterEdit).toHaveBeenCalled()
    expect(s.session.openFile).not.toHaveBeenCalled()
  })

  it('preserves changes typed in the current file while a write was pending', async () => {
    const s = setup()
    const writing = gate()
    s.applyEdits.mockImplementationOnce(() => writing.promise)
    s.enqueue(1)
    await vi.waitFor(() => expect(s.applyEdits).toHaveBeenCalledOnce())
    s.editor.code = 'newer = 3'
    writing.resolve(undefined)
    await s.idle()
    expect(s.editor.code).toBe('newer = 3')
    expect(s.editor.refreshAfterEdit).not.toHaveBeenCalled()
  })

  it('requires an explicit patch and permits the next authorized edit', async () => {
    const s = setup()
    s.enqueue(1, { patch: false })
    s.enqueue(2)
    await s.idle()
    expect(s.applyEdits).toHaveBeenCalledOnce()
    expect(s.applyEdits.mock.calls[0][1][0].contents).toBe('edit-2')
  })

  it('refreshes the editor once the edit has been applied', async () => {
    const s = setup()
    s.enqueue(1)
    await s.idle()
    expect(s.editor.refreshAfterEdit).toHaveBeenCalledOnce()
    expect(s.editor.applyProjectCode).toHaveBeenCalledBefore(
      s.editor.refreshAfterEdit
    )
  })
})

function localDocument() {
  const lifetime = new AbortController()
  const opening = {
    signal: lifetime.signal,
    project: signal({ contents: { path: '/workspace/demo' } }),
  } as unknown as OpenProjectSession
  const history = createProjectHistory(lifetime.signal)
  const { document, dispose } = createEditorDocument('initial', () => true, {
    isolate: () => history.shouldIsolate(document),
    record: (discarded) => history.record(document, discarded),
    replayed: (direction) => history.replayed(direction, document),
  })
  const src = signal('/workspace/demo/main.kcl')
  const editor: Editor = {
    ...document,
    get state() {
      return document.state
    },
    id: Symbol(),
    src,
    readOnly: signal(false),
    classification: signal({ languageId: 'kcl' }),
  }
  const adopt = vi.fn()
  const write = vi.fn(async () => {})
  const operations = openingEdits(
    opening,
    { applyEdits: write },
    {
      editors: signal([editor]),
      openingFor: () => opening,
      closeEditor: vi.fn(),
    },
    {
      state: () => signal({ dirty: false, saving: false }),
      adopt,
      withSourceLock: (_, run) => run(),
    }
  )
  const delivery = new ZookeeperEditPatchHistory(
    {
      findEditor: (path: string) =>
        editor.src.peek() === path ? editor : undefined,
    },
    { readFile: vi.fn() }
  )
  const request = setupProcessor('local', false, operations, delivery)
  return { request, editor, history, adopt, dispose, delivery, src }
}

it('groups streamed edits into one project Undo step without a Modeling view', async () => {
  const { request, editor, history, adopt, dispose, delivery } = localDocument()
  try {
    request.enqueue(1, { modified: true })
    await request.idle()
    expect(editor.contents.peek()).toBe('edit-1')
    expect(history.canUndo.peek()).toBe(false)
    const next = request.requestFor(2, { modified: true })
    request.processor.enqueue({ ...next, exchangeId: 1 }, () => {})
    await request.idle()
    delivery.finishPending()
    expect(editor.contents.peek()).toBe('edit-2')
    expect(adopt).toHaveBeenCalledWith(editor, 'edit-2')
    expect(history.canUndo.peek()).toBe(true)
    editor.dispatch({
      changes: { from: 6, insert: '!' },
      userEvent: 'input.type',
    })
    expect(await history.run('undo')).toBe(true)
    expect(editor.contents.peek()).toBe('edit-2')
    expect(await history.run('undo')).toBe(true)
    expect(editor.contents.peek()).toBe('initial')
    expect(history.canUndo.peek()).toBe(false)
    expect(await history.run('redo')).toBe(true)
    expect(editor.contents.peek()).toBe('edit-2')
  } finally {
    dispose()
  }
})

it('does not record a partial Undo for a multi-file edit or a file creation', async () => {
  const { request, history, dispose, delivery } = localDocument()
  try {
    request.enqueue(1)
    await request.idle()
    delivery.finishPending()
    expect(history.canUndo.peek()).toBe(false)
    request.enqueue(2, {
      modified: true,
      files: { 'main.kcl': 'new', 'part.kcl': 'part' },
    })
    await request.idle()
    delivery.finishPending()
    expect(history.canUndo.peek()).toBe(false)
  } finally {
    dispose()
  }
})

it('ignores an edit whose document was renamed before the reply finished', async () => {
  const { request, src, history, dispose, delivery } = localDocument()
  try {
    request.enqueue(1, { modified: true })
    await request.idle()
    src.value = '/workspace/demo/renamed.kcl'
    delivery.finishPending()
    expect(history.canUndo.peek()).toBe(false)
  } finally {
    dispose()
  }
})

it('keeps newer typing separate when the Zookeeper reply ends late', async () => {
  const { request, editor, history, dispose, delivery } = localDocument()
  try {
    request.enqueue(1, { modified: true })
    await request.idle()
    editor.dispatch({
      changes: { from: 6, insert: '!' },
      userEvent: 'input.type',
    })
    delivery.finishPending()
    expect(editor.contents.peek()).toBe('edit-1!')
    expect(await history.run('undo')).toBe(true)
    expect(editor.contents.peek()).toBe('edit-1')
    expect(history.canUndo.peek()).toBe(false)
  } finally {
    dispose()
  }
})

it('does not group intervening typing into a streamed edit', async () => {
  const { request, editor, history, dispose, delivery } = localDocument()
  try {
    request.enqueue(1, { modified: true })
    await request.idle()
    editor.dispatch({
      changes: { from: 6, insert: '!' },
      userEvent: 'input.type',
    })
    const next = request.requestFor(2, {
      modified: true,
      files: { 'main.kcl': 'edit-2!' },
    })
    request.processor.enqueue({ ...next, exchangeId: 1 }, () => {})
    await request.idle()
    delivery.finishPending()
    expect(editor.contents.peek()).toBe('edit-2!')
    expect(await history.run('undo')).toBe(true)
    expect(editor.contents.peek()).toBe('edit-2')
    expect(history.canUndo.peek()).toBe(false)
  } finally {
    dispose()
  }
})
