import { it, expect, vi } from 'vitest'
import { createCheckpointReplay } from '@src/lib/kcl/execution/checkpointReplay'
import { createEmptyAst } from '@src/editor/plugins/ast'
import type RustContext from '@src/lib/rustContext'

it('does not start recovery when a newer undo supersedes a failed restore', async () => {
  const first = Promise.withResolvers<never>()
  const restoreSketchCheckpoint = vi
    .fn()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce({
      kclSource: { text: 'latest' },
      sceneGraphDelta: {},
    })
  const replay = createCheckpointReplay({
    restoreSketchCheckpoint,
    hackSetProgram: vi.fn(),
  })
  const request = { current: () => true, source: () => '', rebuild: vi.fn() }
  const old = replay.restore(10, request)
  const next = replay.restore(9, request)
  first.reject(new Error('Expired'))
  expect(await old).toBeUndefined()
  expect(await next).toMatchObject({
    checkpointId: 9,
    sourceDelta: { text: 'latest' },
    writeToDisk: true,
    addToHistory: false,
  })
  expect(request.rebuild).not.toHaveBeenCalled()
})

it.each([true, false])(
  'rechecks the native session before replacing the sketch after a fallback rebuild (retired %s)',
  async (retired) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const hackSetProgram = vi
        .fn()
        .mockResolvedValue({ type: 'Success', sceneGraph: {}, execOutcome: {} })
      const replay = createCheckpointReplay({
        restoreSketchCheckpoint: vi
          .fn()
          .mockRejectedValue(new Error('Expired')),
        hackSetProgram,
      })
      const input: Parameters<RustContext['hackSetProgram']> = [
        createEmptyAst(),
        {},
      ]
      const result = await replay.restore(4, {
        current: () => true,
        source: () => 'recovered',
        rebuild: async (text) => {
          expect(text).toBe('recovered')
          if (retired) replay.invalidate()
          return input
        },
      })
      if (retired) {
        expect(hackSetProgram).not.toHaveBeenCalled()
        expect(result).toBeUndefined()
      } else {
        expect(hackSetProgram).toHaveBeenCalledWith(...input)
        expect(result).toMatchObject({
          sourceDelta: { text: 'recovered' },
          sceneGraphDelta: { invalidates_ids: true },
          writeToDisk: false,
          addToHistory: false,
          checkpointId: null,
        })
      }
    } finally {
      warn.mockRestore()
    }
  }
)

it('rebuilds a Code edit without echoing it into the editor or replaying an older checkpoint', async () => {
  const restoreSketchCheckpoint = vi.fn()
  const hackSetProgram = vi
    .fn()
    .mockResolvedValueOnce({
      type: 'Success',
      sceneGraph: {},
      execOutcome: {},
      checkpointId: 21,
    })
    .mockResolvedValueOnce({ type: 'Failure' })
  const replay = createCheckpointReplay({
    restoreSketchCheckpoint,
    hackSetProgram,
  })
  const input: Parameters<RustContext['hackSetProgram']> = [
    createEmptyAst(),
    {},
  ]
  const request = {
    current: () => true,
    source: () => 'answer = 42',
    rebuild: async () => input,
  }
  expect(await replay.restore(null, request)).toMatchObject({
    sourceDelta: { text: 'answer = 42' },
    checkpointId: 21,
    writeToDisk: false,
    updateEditor: false,
    addToHistory: false,
  })
  expect(await replay.restore(null, request)).toBe('exit')
  expect(restoreSketchCheckpoint).not.toHaveBeenCalled()
})
