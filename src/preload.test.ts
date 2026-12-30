import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const fsPromisesMock = vi.hoisted(() => ({
  rename: vi.fn(),
  stat: vi.fn(),
  lstat: vi.fn(),
  open: vi.fn(),
  mkdir: vi.fn(),
  cp: vi.fn(),
  rm: vi.fn(),
  access: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
  readdir: vi.fn(),
  constants: { R_OK: 4, W_OK: 2 },
}))

const exposeInMainWorldMock = vi.hoisted(() => vi.fn())

const ipcRendererMock = vi.hoisted(() => ({
  on: vi.fn(),
  invoke: vi.fn(),
  removeListener: vi.fn(),
}))

vi.mock('node:fs/promises', () => ({
  default: fsPromisesMock,
}))

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: exposeInMainWorldMock,
  },
  ipcRenderer: ipcRendererMock,
}))

vi.mock('chokidar', () => ({
  default: {
    watch: vi.fn(() => ({
      on: vi.fn(),
      off: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
    })),
  },
}))

import { move, openExternal } from '@src/preload'

// Capture the exposed API before other suites clear mock call history.
const api = exposeInMainWorldMock.mock.calls.find(
  ([name]) => name === 'electron'
)![1] as NonNullable<typeof window.electron>

describe('Playground bridge', () => {
  it('scopes progress to the turn and removes the listener when the request fails', async () => {
    const report = vi.fn()
    ipcRendererMock.invoke.mockRejectedValueOnce(new Error('Closed'))
    const turn = api.playgroundCodex(
      {
        type: 'project',
        projectRoot: '/lake',
        request: {
          type: 'design',
          id: 'local',
          version: 1,
          history: [],
          prompt: 'Edit',
          context: '{}',
        },
      },
      report
    )
    const [channel, listener] = ipcRendererMock.on.mock.calls.at(-1)!
    listener({}, { id: 'other', status: 'Private' })
    const update = { id: 'local', status: 'Checking…' }
    listener({}, update)
    await expect(turn).rejects.toThrow('Closed')
    expect(report).toHaveBeenCalledExactlyOnceWith(update)
    expect(ipcRendererMock.removeListener).toHaveBeenCalledWith(
      channel,
      listener
    )
  })

  it('forwards a single request on the fixed plugin channel', async () => {
    ipcRendererMock.invoke.mockClear()
    const result = { ok: false, error: 'Sign in to Codex.' }
    ipcRendererMock.invoke.mockResolvedValueOnce(result)
    await expect(api.playgroundCodex({ type: 'status' })).resolves.toBe(result)
    expect(ipcRendererMock.invoke).toHaveBeenCalledExactlyOnceWith(
      'plugin:playground:codex',
      { type: 'status' }
    )
  })
})

describe('filesystem bridge', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('can inspect a link without following its target', async () => {
    const link = { mode: 0xa000 }
    fsPromisesMock.lstat.mockResolvedValueOnce(link)
    await expect(
      api.stat('/project/link', { followSymlinks: false })
    ).resolves.toBe(link)
    expect(fsPromisesMock.lstat).toHaveBeenCalledWith('/project/link')
  })

  it('rejects a special entry before opening it', async () => {
    fsPromisesMock.lstat.mockResolvedValueOnce({ isFile: () => false })

    await expect(api.readFileBounded('/project/pipe', 3)).rejects.toBe('EINVAL')
    expect(fsPromisesMock.open).not.toHaveBeenCalled()
  })

  it('caps reads when the file grows after stat and closes the handle', async () => {
    const close = vi.fn().mockResolvedValue(undefined)
    const read = vi.fn().mockResolvedValue({ bytesRead: 4 })
    fsPromisesMock.lstat.mockResolvedValueOnce({ isFile: () => true })
    fsPromisesMock.open.mockResolvedValueOnce({
      stat: async () => ({ isFile: () => true, size: 3 }),
      read,
      close,
    })

    await expect(api.readFileBounded('/project/large.kcl', 3)).rejects.toBe(
      'EFBIG'
    )
    expect(read).toHaveBeenCalledExactlyOnceWith(
      expect.any(Uint8Array),
      0,
      4,
      0
    )
    expect(close).toHaveBeenCalledOnce()
  })
})

describe('move', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fsPromisesMock.stat.mockResolvedValue({
      isDirectory: () => false,
    })
    fsPromisesMock.rename.mockResolvedValue(undefined)
    fsPromisesMock.mkdir.mockResolvedValue(undefined)
    fsPromisesMock.cp.mockResolvedValue(undefined)
    fsPromisesMock.rm.mockResolvedValue(undefined)
  })

  it('renames directly when possible', async () => {
    const result = await move('source.txt', 'dest.txt')

    expect(result).toBeUndefined()
    expect(fsPromisesMock.rename).toHaveBeenCalledTimes(1)
    expect(fsPromisesMock.rename).toHaveBeenCalledWith('source.txt', 'dest.txt')
    expect(fsPromisesMock.mkdir).not.toHaveBeenCalled()
    expect(fsPromisesMock.cp).not.toHaveBeenCalled()
    expect(fsPromisesMock.rm).not.toHaveBeenCalled()
  })

  it('creates destination directories when rename fails with ENOENT', async () => {
    const destination = path.join('tmp', 'dir', 'file.txt')
    fsPromisesMock.rename
      .mockRejectedValueOnce({ code: 'ENOENT' })
      .mockResolvedValueOnce(undefined)

    await move('source.txt', destination)

    expect(fsPromisesMock.mkdir).toHaveBeenCalledWith(path.join('tmp', 'dir'), {
      recursive: true,
    })
    expect(fsPromisesMock.rename).toHaveBeenCalledTimes(2)
    expect(fsPromisesMock.cp).not.toHaveBeenCalled()
    expect(fsPromisesMock.rm).not.toHaveBeenCalled()
  })

  it('falls back to copy and delete when rename fails with EXDEV', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    fsPromisesMock.rename.mockRejectedValueOnce({ code: 'EXDEV' })
    fsPromisesMock.cp.mockResolvedValueOnce('copied')
    fsPromisesMock.rm.mockResolvedValueOnce('removed')

    const result = await move('source.txt', 'dest.txt')

    expect(result).toEqual(['copied', 'removed'])
    expect(fsPromisesMock.cp).toHaveBeenCalledWith('source.txt', 'dest.txt', {
      recursive: true,
    })
    expect(fsPromisesMock.rm).toHaveBeenCalledWith('source.txt', {
      recursive: true,
    })
    consoleSpy.mockRestore()
  })

  it('returns the error for non-EXDEV failures', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const error = { code: 'EACCES' }
    fsPromisesMock.rename.mockRejectedValueOnce(error)
    fsPromisesMock.readdir.mockResolvedValueOnce([])
    fsPromisesMock.stat.mockResolvedValue({
      isDirectory: () => false,
    })

    const result = await move('source.txt', 'dest.txt')

    expect(result).toBe(error)
    expect(fsPromisesMock.readdir).not.toHaveBeenCalled()
    expect(fsPromisesMock.cp).not.toHaveBeenCalled()
    expect(fsPromisesMock.rm).not.toHaveBeenCalled()
    consoleSpy.mockRestore()
  })
})

describe('openExternal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('invokes the main process with normalized http URLs', async () => {
    ipcRendererMock.invoke.mockResolvedValue(undefined)

    await expect(openExternal('https://zoo.dev/docs')).resolves.toBeUndefined()

    expect(ipcRendererMock.invoke).toHaveBeenCalledWith(
      'shell.openExternal',
      'https://zoo.dev/docs'
    )
  })

  it('rejects unsupported URL schemes before invoking the main process', async () => {
    await expect(openExternal('file:///tmp/payload.exe')).rejects.toThrow(
      'External URL protocol is not allowed: file:'
    )
    await expect(openExternal('javascript:alert(1)')).rejects.toThrow(
      'External URL protocol is not allowed: javascript:'
    )

    expect(ipcRendererMock.invoke).not.toHaveBeenCalled()
  })
})
