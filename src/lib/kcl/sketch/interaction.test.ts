import * as Effect from 'effect/Effect'
import { expect, it, vi } from 'vitest'
import {
  sketchCapabilities,
  nativeEdit,
  runInteraction,
} from '@src/lib/kcl/sketch/interaction'
import type { SketchHost, SketchInput } from '@src/lib/kcl/sketch/workflow'

it('ignores unrelated and stale input and drains preview work before committing', async () => {
  const preview = Promise.withResolvers<undefined>()
  const done = vi.fn()
  const commit = vi.fn()
  const received = vi.fn()
  const release = vi.fn(() => preview.promise)
  let click!: (event: SketchInput) => void
  const tool = runInteraction(
    Effect.gen(function* () {
      const scene = yield* sketchCapabilities('pick')
      received(Object.keys(scene))
      const pick = yield* scene.pick({ kind: 'point' })
      if (pick.type === 'add point') commit(pick.data)
    }),
    {} as SketchHost,
    (_, send) => {
      click = send
      return release
    },
    done
  )
  expect(received).toHaveBeenCalledExactlyOnceWith(['pick'])
  tool.send({ type: 'confirmed' })
  click({ type: 'add point', data: [1, 2] })
  click({ type: 'add point', data: [9, 9] })
  await vi.waitFor(() => expect(release).toHaveBeenCalledOnce())
  expect(commit).not.toHaveBeenCalled()
  preview.resolve(undefined)
  await vi.waitFor(() => expect(done).toHaveBeenCalledOnce())
  expect(commit).toHaveBeenCalledExactlyOnceWith([1, 2])
})

it('waits for native work on disposal and suppresses the continuation', async () => {
  const edit = Promise.withResolvers<undefined>()
  const completed = vi.fn()
  const tool = runInteraction(
    Effect.gen(function* () {
      yield* nativeEdit(() => edit.promise)
      completed()
    }),
    {} as SketchHost,
    vi.fn(),
    completed
  )
  const drained = vi.fn()
  const disposed = tool.dispose().then(drained)
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(drained).not.toHaveBeenCalled()
  edit.resolve(undefined)
  await disposed
  expect(completed).not.toHaveBeenCalled()
})
