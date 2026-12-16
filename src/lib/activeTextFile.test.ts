import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const TEN_MIB = 10 * 1024 * 1024

const mocks = vi.hoisted(() => ({
  readFile:
    vi.fn<(path: string, options: unknown) => Promise<string | Uint8Array>>(),
  stat: vi.fn(),
  writeFile: vi.fn<(path: string, data: Uint8Array) => Promise<void>>(),
  basename: vi.fn((path: string) => path.slice(path.lastIndexOf('/') + 1)),
  reportFileOperationError: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock('react-hot-toast', () => ({ default: { error: mocks.toastError } }))

vi.mock('@src/lib/fs-zds', () => ({
  default: {
    readFile: mocks.readFile,
    writeFile: mocks.writeFile,
    basename: mocks.basename,
  },
}))

vi.mock('@src/lib/desktop', () => ({
  isPathNotFoundError: (error: unknown) =>
    error === 'ENOENT' ||
    (typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === 'ENOENT'),
}))

vi.mock('@src/lib/fileSystem/operationErrors', () => ({
  reportFileOperationError: mocks.reportFileOperationError,
}))

const importModule = () => import('@src/lib/activeTextFile')
let mod: Awaited<ReturnType<typeof importModule>>

const fileOperations = {
  stat: mocks.stat,
  readFile: async (path: string) => {
    const contents = await mocks.readFile(path, undefined)
    return typeof contents === 'string'
      ? new TextEncoder().encode(contents)
      : contents
  },
  writeFile: (path: string, contents: string | Uint8Array) =>
    mocks.writeFile(
      path,
      typeof contents === 'string'
        ? new TextEncoder().encode(contents)
        : contents
    ),
} as unknown as FileOperationsRegistryService

/** Flush the microtask queue (works under both real and fake timers). */
function flushMicrotasks() {
  return Promise.resolve().then(() => Promise.resolve())
}

function decode(bytes: Uint8Array) {
  return new TextDecoder().decode(bytes)
}

beforeEach(async () => {
  // Fresh module state (signal, pending write, request id) for each test.
  vi.resetModules()
  vi.clearAllMocks()
  mocks.readFile.mockResolvedValue('')
  mocks.stat.mockResolvedValue({ size: 0 })
  mocks.writeFile.mockResolvedValue(undefined)
  mod = await importModule()
})

it('protects debounced and outstanding text edits from remote project refreshes', async () => {
  const gate = Promise.withResolvers<undefined>()
  mocks.writeFile.mockReturnValueOnce(gate.promise)
  mod.activeTextFileSignal.value = {
    path: '/project/note.md',
    name: 'note.md',
    text: '',
    status: 'ready',
  }
  mod.scheduleActiveTextFileWrite(fileOperations, '/project/note.md', 'unsaved')
  expect(mod.hasPendingActiveTextFileWrite('/project')).toBe(true)
  expect(mod.hasPendingActiveTextFileWrite('/project-copy')).toBe(false)
  const write = mod.flushActiveTextFileWrite()
  expect(mod.hasPendingActiveTextFileWrite('/project')).toBe(true)
  gate.resolve(undefined)
  await write
  expect(mod.hasPendingActiveTextFileWrite('/project')).toBe(false)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('text file detection', () => {
  it.each([
    ['invalid UTF-8', new Uint8Array([0xc3, 0x28])],
    ['NUL byte', new Uint8Array([0x61, 0, 0x62])],
    ['escape control character', new Uint8Array([0x61, 0x1b, 0x62])],
    [
      'NUL after 16 KiB',
      new TextEncoder().encode('text'.repeat(4096) + '\u0000'),
    ],
  ])('rejects %s even with a text extension', async (_name, bytes) => {
    mocks.readFile.mockResolvedValueOnce(bytes)
    await mod.openActiveTextFile(fileOperations, '/proj/readme.md')
    expect(mod.activeTextFileSignal.value).toMatchObject({
      status: 'error',
      text: '',
      error: 'This file is binary or is not UTF-8 text.',
    })
    mod.scheduleActiveTextFileWrite(fileOperations, '/proj/readme.md', '')
    await mod.flushActiveTextFileWrite()
    expect(mocks.writeFile).not.toHaveBeenCalled()
  })

  it.each([
    '',
    'plain text',
    'café 中文 🚀',
    '\t \n\r\n\r',
    '\ufefftitle = "Example"\r\n',
  ])('preserves supported text %j', async (text) => {
    mocks.readFile.mockResolvedValueOnce(text)
    await mod.openActiveTextFile(fileOperations, '/proj/config.toml')
    expect(mod.activeTextFileSignal.value).toMatchObject({
      status: 'ready',
      text,
    })
  })

  it('rejects oversized files before reading them', async () => {
    mocks.stat.mockResolvedValueOnce({
      size: TEN_MIB + 1,
    })
    await mod.openActiveTextFile(fileOperations, '/proj/large.log')
    expect(mocks.readFile).not.toHaveBeenCalled()
    expect(mod.activeTextFileSignal.value).toMatchObject({
      status: 'too-large',
    })
  })

  it('rejects files that grow past the limit between stat and read', async () => {
    mocks.readFile.mockResolvedValueOnce(new Uint8Array(TEN_MIB + 1).fill(97))
    await mod.openActiveTextFile(fileOperations, '/proj/growing.log')
    expect(mod.activeTextFileSignal.value).toMatchObject({
      status: 'too-large',
    })
  })

  it('accepts a file exactly at the size limit', async () => {
    const text = 'a'.repeat(TEN_MIB)
    mocks.stat.mockResolvedValueOnce({ size: TEN_MIB })
    mocks.readFile.mockResolvedValueOnce(text)
    await mod.openActiveTextFile(fileOperations, '/proj/boundary.txt')
    expect(mod.activeTextFileSignal.value).toMatchObject({
      status: 'ready',
      text,
    })
  })

  it('allows an oversized file after confirmation while it stays selected', async () => {
    const path = '/proj/large.csv'
    const text = 'a'.repeat(TEN_MIB + 1)
    mocks.stat.mockResolvedValue({ size: text.length })
    mocks.readFile.mockResolvedValue(text)

    await mod.openActiveTextFile(fileOperations, path, {
      approvedBytes: text.length,
    })
    expect(mod.activeTextFileSignal.value).toMatchObject({
      status: 'ready',
      text,
    })

    await mod.openActiveTextFile(fileOperations, path)
    expect(mod.activeTextFileSignal.value).toMatchObject({
      status: 'ready',
      text,
    })

    await mod.openActiveTextFile(fileOperations, '/proj/other.csv')
    await mod.openActiveTextFile(fileOperations, path)
    expect(mod.activeTextFileSignal.value).toMatchObject({
      status: 'too-large',
    })
    expect(mocks.readFile).toHaveBeenCalledTimes(2)
  })

  it('requires a new confirmation when the selected file grows past its approved size', async () => {
    const path = '/proj/large.csv'
    const text = 'a'.repeat(TEN_MIB + 1)
    mocks.stat.mockResolvedValue({ size: text.length })
    mocks.readFile.mockResolvedValue(text)
    await mod.openActiveTextFile(fileOperations, path, {
      approvedBytes: text.length,
    })

    mocks.readFile.mockResolvedValueOnce(`${text}a`)
    await mod.openActiveTextFile(fileOperations, path)
    expect(mod.activeTextFileSignal.value).toMatchObject({
      status: 'too-large',
      size: text.length + 1,
    })

    await mod.openActiveTextFile(fileOperations, path, {
      approvedBytes: text.length + 1,
    })
    mod.adoptStorageTextSnapshot(
      '/proj',
      new Map([[path, new Uint8Array(text.length + 2)]])
    )
    expect(mod.activeTextFileSignal.value).toMatchObject({
      status: 'too-large',
      size: text.length + 2,
    })
  })
})

describe('openActiveTextFile', () => {
  it('transitions loading -> ready with the file contents', async () => {
    let resolveRead!: (value: string) => void
    mocks.readFile.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        resolveRead = resolve
      })
    )

    const promise = mod.openActiveTextFile(fileOperations, '/proj/readme.md')
    await flushMicrotasks()

    expect(mod.activeTextFileSignal.value).toEqual({
      path: '/proj/readme.md',
      name: 'readme.md',
      text: '',
      status: 'loading',
    })

    resolveRead('hello world')
    await promise

    expect(mod.activeTextFileSignal.value).toEqual({
      path: '/proj/readme.md',
      name: 'readme.md',
      text: 'hello world',
      status: 'ready',
    })
  })

  it('transitions to error when the read fails', async () => {
    mocks.readFile.mockRejectedValueOnce(new Error('boom'))

    await mod.openActiveTextFile(fileOperations, '/proj/readme.md')

    expect(mod.activeTextFileSignal.value).toEqual({
      path: '/proj/readme.md',
      name: 'readme.md',
      text: '',
      status: 'error',
      error: 'boom',
    })
  })

  it('discards a stale read when a newer file is opened (race)', async () => {
    let resolveA!: (value: string) => void
    let resolveB!: (value: string) => void
    mocks.readFile
      .mockReturnValueOnce(
        new Promise<string>((resolve) => {
          resolveA = resolve
        })
      )
      .mockReturnValueOnce(
        new Promise<string>((resolve) => {
          resolveB = resolve
        })
      )

    const promiseA = mod.openActiveTextFile(fileOperations, '/proj/a.md')
    await flushMicrotasks()
    const promiseB = mod.openActiveTextFile(fileOperations, '/proj/b.md')
    await flushMicrotasks()

    resolveB('B contents')
    await promiseB
    expect(mod.activeTextFileSignal.value).toMatchObject({
      path: '/proj/b.md',
      status: 'ready',
      text: 'B contents',
    })

    // A resolves last but is stale — it must not clobber B.
    resolveA('A contents')
    await promiseA
    expect(mod.activeTextFileSignal.value).toMatchObject({
      path: '/proj/b.md',
      status: 'ready',
      text: 'B contents',
    })
  })
})

describe('scheduleActiveTextFileWrite', () => {
  async function openReady(path: string, contents = 'initial') {
    mocks.readFile.mockResolvedValueOnce(contents)
    await mod.openActiveTextFile(fileOperations, path)
  }

  it('debounces rapid edits into a single write of the latest text', async () => {
    vi.useFakeTimers()
    await openReady('/proj/readme.md')

    mod.scheduleActiveTextFileWrite(fileOperations, '/proj/readme.md', 'a')
    await vi.advanceTimersByTimeAsync(1_000)
    mod.scheduleActiveTextFileWrite(fileOperations, '/proj/readme.md', 'ab')
    await vi.advanceTimersByTimeAsync(1_000)
    mod.scheduleActiveTextFileWrite(fileOperations, '/proj/readme.md', 'abc')
    await vi.advanceTimersByTimeAsync(1_499)
    expect(mocks.writeFile).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)

    expect(mocks.writeFile).toHaveBeenCalledTimes(1)
    const [path, bytes] = mocks.writeFile.mock.calls[0]
    expect(path).toBe('/proj/readme.md')
    expect(decode(bytes)).toBe('abc')
  })

  it('ignores writes for a file that is no longer active', async () => {
    vi.useFakeTimers()
    await openReady('/proj/readme.md')

    mod.scheduleActiveTextFileWrite(fileOperations, '/proj/other.md', 'nope')
    await vi.advanceTimersByTimeAsync(1500)

    expect(mocks.writeFile).not.toHaveBeenCalled()
  })

  it('swallows path-not-found errors (file deleted underneath)', async () => {
    vi.useFakeTimers()
    await openReady('/proj/readme.md')
    mocks.writeFile.mockRejectedValueOnce({ code: 'ENOENT' })

    mod.scheduleActiveTextFileWrite(fileOperations, '/proj/readme.md', 'edited')
    // Must not throw / reject even though the write fails with ENOENT.
    await vi.advanceTimersByTimeAsync(1500)

    expect(mocks.writeFile).toHaveBeenCalledTimes(1)
    expect(mocks.reportFileOperationError).not.toHaveBeenCalled()
  })

  it('reports autosave failures without including the path or contents', async () => {
    vi.useFakeTimers()
    await openReady('/proj/readme.md')
    const error = new Error('permission denied')
    mocks.writeFile.mockRejectedValueOnce(error)

    mod.scheduleActiveTextFileWrite(
      fileOperations,
      '/proj/readme.md',
      'private contents'
    )
    await vi.advanceTimersByTimeAsync(1500)

    expect(mocks.reportFileOperationError).toHaveBeenCalledWith({
      error,
      operation: 'save_text_file',
      risk: 'write',
      source: 'ActiveTextFile',
      extra: {
        phase: 'write',
        contentLength: 16,
      },
    })
    expect(
      JSON.stringify(mocks.reportFileOperationError.mock.calls)
    ).not.toContain('/proj/readme.md')
    expect(
      JSON.stringify(mocks.reportFileOperationError.mock.calls)
    ).not.toContain('private contents')
  })
})

describe('flushActiveTextFileWrite', () => {
  it('writes the pending edit immediately and cancels the timer', async () => {
    vi.useFakeTimers()
    mocks.readFile.mockResolvedValueOnce('initial')
    await mod.openActiveTextFile(fileOperations, '/proj/readme.md')

    mod.scheduleActiveTextFileWrite(
      fileOperations,
      '/proj/readme.md',
      'flushed'
    )
    await mod.flushActiveTextFileWrite()

    expect(mocks.writeFile).toHaveBeenCalledTimes(1)
    expect(decode(mocks.writeFile.mock.calls[0][1])).toBe('flushed')

    // The debounce timer must not fire a second (duplicate) write.
    await vi.advanceTimersByTimeAsync(1500)
    expect(mocks.writeFile).toHaveBeenCalledTimes(1)
  })
})

describe('switching files', () => {
  it('does not reopen a file after clearing during a pending save', async () => {
    await mod.openActiveTextFile(fileOperations, '/proj/a.txt')
    mod.scheduleActiveTextFileWrite(fileOperations, '/proj/a.txt', 'edited')
    const save = Promise.withResolvers<undefined>()
    mocks.writeFile.mockReturnValueOnce(save.promise)
    const opening = mod.openActiveTextFile(fileOperations, '/proj/b.json')
    await flushMicrotasks()

    mod.clearActiveTextFile()
    save.resolve(undefined)
    await opening
    expect(mod.activeTextFileSignal.value).toBeNull()
  })

  it('discards a pending stat when another file opens', async () => {
    const stat = Promise.withResolvers<{ size: number }>()
    mocks.stat.mockReturnValueOnce(stat.promise)
    const opening = mod.openActiveTextFile(fileOperations, '/proj/a.json')
    await flushMicrotasks()
    await mod.openActiveTextFile(fileOperations, '/proj/b.yaml')

    stat.resolve({ size: 0 })
    await opening
    expect(mocks.readFile).not.toHaveBeenCalledWith('/proj/a.json', undefined)
    expect(mod.activeTextFileSignal.value).toMatchObject({
      path: '/proj/b.yaml',
      status: 'ready',
    })
  })

  it('persists pending edits to the outgoing file before opening a new one', async () => {
    mocks.readFile.mockResolvedValueOnce('A')
    await mod.openActiveTextFile(fileOperations, '/proj/a.md')
    mod.scheduleActiveTextFileWrite(fileOperations, '/proj/a.md', 'A edited')

    // Opening B must flush A's edit to A's own path first.
    mocks.readFile.mockResolvedValueOnce('B')
    await mod.openActiveTextFile(fileOperations, '/proj/b.md')

    expect(mocks.writeFile).toHaveBeenCalledTimes(1)
    expect(mocks.writeFile.mock.calls[0][0]).toBe('/proj/a.md')
    expect(decode(mocks.writeFile.mock.calls[0][1])).toBe('A edited')
    expect(mod.activeTextFileSignal.value).toMatchObject({
      path: '/proj/b.md',
      status: 'ready',
      text: 'B',
    })
  })

  it('displays another file and restores outgoing edits without waiting for a slow save', async () => {
    mocks.readFile.mockResolvedValueOnce('A')
    await mod.openActiveTextFile(fileOperations, '/proj/a.md')
    const gate = Promise.withResolvers<undefined>()
    mocks.writeFile.mockReturnValueOnce(gate.promise)
    mod.scheduleActiveTextFileWrite(fileOperations, '/proj/a.md', 'A edited')
    mocks.readFile.mockResolvedValueOnce('B')
    await mod.openActiveTextFile(fileOperations, '/proj/b.md')
    expect(mod.activeTextFileSignal.value).toMatchObject({
      path: '/proj/b.md',
      text: 'B',
      status: 'ready',
    })
    mocks.readFile.mockResolvedValueOnce('A')
    await mod.openActiveTextFile(fileOperations, '/proj/a.md')
    expect(mod.activeTextFileSignal.value).toMatchObject({
      text: 'A edited',
      status: 'ready',
    })
    gate.resolve(undefined)
    await flushMicrotasks()
    expect(mocks.writeFile).toHaveBeenCalledTimes(1)
  })

  it('adopts cloud contents and cancels delayed and queued text saves from the old snapshot', async () => {
    vi.useFakeTimers()
    mocks.readFile.mockResolvedValue('old')
    await mod.openActiveTextFile(fileOperations, '/proj/note.md')
    const gate = Promise.withResolvers<undefined>()
    mocks.writeFile.mockReturnValueOnce(gate.promise)
    mod.scheduleActiveTextFileWrite(
      fileOperations,
      '/proj/note.md',
      'in flight'
    )
    const first = mod.flushActiveTextFileWrite()
    await flushMicrotasks()
    mod.scheduleActiveTextFileWrite(
      fileOperations,
      '/proj/note.md',
      'queued stale'
    )
    const second = mod.flushActiveTextFileWrite()
    await flushMicrotasks()
    mod.scheduleActiveTextFileWrite(
      fileOperations,
      '/proj/note.md',
      'debounced stale'
    )
    mod.adoptStorageTextSnapshot(
      '/proj',
      new Map([['/proj/note.md', new TextEncoder().encode('cloud truth')]])
    )
    expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(
      'This project changed in the cloud. The latest cloud version replaced your unsaved edits.',
      { id: 'cloud-project-conflict' }
    )
    await vi.advanceTimersByTimeAsync(7_000)
    gate.resolve(undefined)
    await Promise.all([first, second])
    expect(mocks.writeFile).toHaveBeenCalledTimes(1)
    expect(mod.activeTextFileSignal.value).toMatchObject({
      text: 'cloud truth',
      status: 'ready',
    })
    mocks.readFile.mockResolvedValue('cloud truth')
    await mod.openActiveTextFile(fileOperations, '/proj/note.md')
    expect(mod.activeTextFileSignal.value).toMatchObject({
      text: 'cloud truth',
    })
  })

  it.each([
    { description: 'malformed UTF-8', contents: new Uint8Array([0xff]) },
    {
      description: 'binary control characters',
      contents: new TextEncoder().encode('before\0after'),
    },
  ])(
    'rejects cloud replacement containing $description and cancels stale saves',
    async ({ contents }) => {
      vi.useFakeTimers()
      mocks.readFile.mockResolvedValueOnce('old')
      await mod.openActiveTextFile(fileOperations, '/proj/note.md')
      mod.scheduleActiveTextFileWrite(
        fileOperations,
        '/proj/note.md',
        'local edit'
      )

      mod.adoptStorageTextSnapshot(
        '/proj',
        new Map([['/proj/note.md', contents]])
      )

      expect(mod.activeTextFileSignal.value).toMatchObject({
        path: '/proj/note.md',
        status: 'error',
        text: '',
        error: 'This file is binary or is not UTF-8 text.',
      })
      await vi.advanceTimersByTimeAsync(7_000)
      expect(mocks.writeFile).not.toHaveBeenCalled()
    }
  )

  it('applies the editor size limit to a cloud replacement', async () => {
    const path = '/proj/note.md'
    await mod.openActiveTextFile(fileOperations, path)

    mod.adoptStorageTextSnapshot(
      '/proj',
      new Map([[path, new Uint8Array(TEN_MIB + 1)]])
    )

    expect(mod.activeTextFileSignal.value).toMatchObject({
      path,
      status: 'too-large',
      text: '',
    })
  })

  it('does not warn when a cloud conflict confirms an already accepted text save', async () => {
    vi.useFakeTimers()
    mocks.readFile.mockResolvedValue('old')
    await mod.openActiveTextFile(fileOperations, '/proj/note.md')
    mod.scheduleActiveTextFileWrite(
      fileOperations,
      '/proj/note.md',
      'accepted edit'
    )
    mod.adoptStorageTextSnapshot(
      '/proj',
      new Map([['/proj/note.md', new TextEncoder().encode('accepted edit')]])
    )
    await vi.advanceTimersByTimeAsync(7_000)
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(mocks.writeFile).not.toHaveBeenCalled()
    expect(mod.activeTextFileSignal.value).toMatchObject({
      text: 'accepted edit',
    })
  })

  it('clearActiveTextFile persists pending edits and clears the signal', async () => {
    mocks.readFile.mockResolvedValueOnce('A')
    await mod.openActiveTextFile(fileOperations, '/proj/a.md')
    mod.scheduleActiveTextFileWrite(fileOperations, '/proj/a.md', 'A edited')

    mod.clearActiveTextFile()
    await flushMicrotasks()

    expect(mod.activeTextFileSignal.value).toBeNull()
    expect(mocks.writeFile).toHaveBeenCalledTimes(1)
    expect(mocks.writeFile.mock.calls[0][0]).toBe('/proj/a.md')
    expect(decode(mocks.writeFile.mock.calls[0][1])).toBe('A edited')
  })
})
