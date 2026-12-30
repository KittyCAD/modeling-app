import {
  createMockRustContext,
  createMockSceneInfra,
} from '@src/machines/sketchSolve/tools/sketchToolTestUtils'
import * as Effect from 'effect/Effect'
import { expect, it, vi } from 'vitest'
import {
  sketchCapabilities,
  nativeEdit,
  runInteraction,
} from '@src/lib/kcl/sketch/interaction'
import type { SketchHost, SketchInput } from '@src/lib/kcl/sketch/workflow'

function host(): SketchHost {
  return {
    sceneInfra: createMockSceneInfra(),
    rustContext: createMockRustContext(),
    sketchId: 0,
    fileSettings: {},
    publish: vi.fn(),
    draft: vi.fn(),
    clearDraft: vi.fn(),
    deleteDraft: vi.fn(),
    report: vi.fn(),
  }
}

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
    host(),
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

it('waits for native work on interruption and suppresses the continuation', async () => {
  const edit = Promise.withResolvers<undefined>()
  const completed = vi.fn()
  const tool = runInteraction(
    Effect.gen(function* () {
      yield* nativeEdit(() => edit.promise)
      completed()
    }),
    host(),
    vi.fn(),
    completed
  )
  const drained = vi.fn()
  const disposed = tool.interrupt().then(drained)
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(drained).not.toHaveBeenCalled()
  edit.resolve(undefined)
  await disposed
  expect(completed).not.toHaveBeenCalled()
})

it('shares one disposal while a preview drains and refuses further picks', async () => {
  const pending = Promise.withResolvers<undefined>()
  const release = vi.fn(() => pending.promise)
  const done = vi.fn()
  const rollback = vi.fn()
  const listen = vi.fn(() => release)
  const tool = runInteraction(
    Effect.gen(function* () {
      const session = yield* sketchCapabilities('pick')
      const input = yield* session.pick({ kind: 'point' })
      if (input.type === 'unequip') rollback()
    }),
    host(),
    listen,
    done
  )
  const disposal = tool.dispose()
  expect(tool.dispose()).toBe(disposal)
  expect(release).toHaveBeenCalledOnce()
  tool.send({ type: 'add point', data: [1, 2] })
  expect(rollback).not.toHaveBeenCalled()
  pending.resolve(undefined)
  await disposal
  expect(rollback).toHaveBeenCalledOnce()
  expect(done).toHaveBeenCalledOnce()
  expect(tool.dispose()).toBe(disposal)
})

it('finishes an edit before disposal and never installs a new listener', async () => {
  const pending = Promise.withResolvers<undefined>()
  const listen = vi.fn()
  const finished = vi.fn()
  const tool = runInteraction(
    Effect.gen(function* () {
      const session = yield* sketchCapabilities('pick')
      yield* nativeEdit(() => pending.promise)
      const next = yield* session.pick({ kind: 'point' })
      finished(next.type)
    }),
    host(),
    listen,
    vi.fn()
  )
  const disposal = tool.dispose()
  pending.resolve(undefined)
  await disposal
  expect(finished).toHaveBeenCalledExactlyOnceWith('unequip')
  expect(listen).not.toHaveBeenCalled()
})

it('waits for an abandoned draft before reporting completion', async () => {
  const removed = Promise.withResolvers<undefined>()
  const done = vi.fn()
  const deleteDraft = vi.fn(() => removed.promise)
  const tool = runInteraction(
    Effect.gen(function* () {
      const session = yield* sketchCapabilities('pick', 'draft')
      session.draft({ segmentIds: [1], constraintIds: [] })
      yield* session.pick({ kind: 'point' })
    }),
    { ...host(), deleteDraft },
    () => () => {},
    done
  )
  const disposal = tool.dispose()
  await vi.waitFor(() => expect(deleteDraft).toHaveBeenCalledOnce())
  expect(done).not.toHaveBeenCalled()
  removed.resolve(undefined)
  await disposal
  expect(done).toHaveBeenCalledOnce()
})
