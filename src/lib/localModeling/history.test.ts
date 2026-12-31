import { signal } from '@preact/signals-core'
import {
  createMiniHistory,
  type MiniTurn,
} from '@src/lib/localModeling/history'
import type { ResourceDirectory } from '@src/lib/resources/directory'
import { expect, test, vi } from 'vitest'

function scope() {
  const files = new Map<string, string>()
  const read = vi.fn(async (name: string) => files.get(name))
  const write = vi.fn(async (name: string, value: string) => {
    files.set(name, value)
  })
  return {
    files,
    read,
    write,
    directory: { read, write } as unknown as Pick<
      ResourceDirectory,
      'read' | 'write'
    >,
  }
}

const turn = (id: string): MiniTurn => ({
  id,
  at: 1_797_000_000_000,
  request: 'Round this edge by 2 mm',
  status: 'applied',
  message: 'Applied Fillet. The model updated.',
})

test('stores Mini turns locally per project and account', async () => {
  const alice = scope()
  const bob = scope()
  const current = signal<{ directory: typeof alice.directory } | undefined>(
    alice
  )
  const history = createMiniHistory(current)
  const stop = history.start()
  try {
    await history.append('/alice/cube', turn('one'), history.generation())
    expect(history.forProject('/alice/cube').value).toEqual([turn('one')])
    expect(alice.write).toHaveBeenCalledOnce()
    expect(history.forProject('/alice/other').value).toEqual([])

    current.value = bob
    expect(history.forProject('/alice/cube').value).toEqual([])
    await history.load('/alice/cube')
    expect(history.forProject('/alice/cube').value).toEqual([])

    current.value = alice
    await history.load('/alice/cube')
    expect(history.forProject('/alice/cube').value).toEqual([turn('one')])
  } finally {
    stop()
  }
})

test('keeps bounded model and timing diagnostics with a turn', async () => {
  const alice = scope()
  const current = signal<{ directory: typeof alice.directory } | undefined>(
    alice
  )
  const history = createMiniHistory(current)
  const stop = history.start()
  try {
    const diagnosticTurn = {
      ...turn('diagnostic'),
      command: 'Fillet',
      durationMs: 1210,
      modelSha256: 'a'.repeat(64),
    }
    await history.append('/cube', diagnosticTurn, history.generation())
    expect(history.forProject('/cube').value).toEqual([diagnosticTurn])
    expect(JSON.parse([...alice.files.values()][0])).toEqual([diagnosticTurn])
  } finally {
    stop()
  }
})

test('does not save a completed turn under a newly selected account', async () => {
  const alice = scope()
  const bob = scope()
  const current = signal<{ directory: typeof alice.directory } | undefined>(
    alice
  )
  const history = createMiniHistory(current)
  const stop = history.start()
  try {
    const startedUnderAlice = history.generation()
    current.value = bob
    await expect(
      history.append('/cube', turn('late'), startedUnderAlice)
    ).rejects.toThrow('account changed')
    expect(bob.write).not.toHaveBeenCalled()
    expect(history.forProject('/cube').value).toEqual([])
  } finally {
    stop()
  }
})

test('ignores a stale local history read after account switching', async () => {
  const alice = scope()
  const bob = scope()
  let finishAlice: ((value: string) => void) | undefined
  alice.read.mockImplementationOnce(
    () =>
      new Promise<string>((resolve) => {
        finishAlice = resolve
      })
  )
  const current = signal<{ directory: typeof alice.directory } | undefined>(
    alice
  )
  const history = createMiniHistory(current)
  const stop = history.start()
  try {
    history.forProject('/cube')
    const oldLoad = history.load('/cube')
    await vi.waitFor(() => expect(finishAlice).toBeDefined())
    current.value = bob
    await history.load('/cube')
    finishAlice?.(JSON.stringify([turn('old')]))
    await oldLoad
    expect(history.forProject('/cube').value).toEqual([])
  } finally {
    stop()
  }
})
