import type { ApiObject } from '@rust/kcl-lib/bindings/FrontendApi'
import { ORIGIN_TARGET } from '@src/machines/sketchSolve/sketchSolveSelection'
import {
  createLineApiObject,
  createMockRustContext,
  createMockSceneInfra,
  createPointApiObject,
  createSceneGraphDelta,
} from '@src/machines/sketchSolve/tools/sketchToolTestUtils'
import { expect, it, vi } from 'vitest'
import { line } from '@src/lib/kcl/sketch/line'
import {
  startSketchTool,
  type SketchInput,
  type PickStage,
  type SketchEdit,
} from '@src/lib/kcl/sketch/workflow'

function start(
  rustContext = createMockRustContext(),
  pendingPreview?: Promise<void>
) {
  const publish = vi.fn(),
    clearDraft = vi.fn(),
    deleteDraft = vi.fn(),
    done = vi.fn(),
    report = vi.fn(),
    draft = vi.fn()
  const stages: PickStage[] = []
  const release = vi.fn()
  const session = startSketchTool(
    line,
    {
      sceneInfra: createMockSceneInfra(),
      rustContext,
      sketchId: 0,
      fileSettings: {},
      publish,
      clearDraft,
      deleteDraft,
      draft,
      report,
    },
    (stage) => {
      stages.push(stage)
      return stage.kind === 'endpoint' && pendingPreview
        ? () => pendingPreview
        : release
    },
    done
  )
  async function send(event: SketchInput, kind: PickStage['kind']) {
    const count = stages.length
    session.send(event)
    await vi.waitFor(() => {
      expect(report).not.toHaveBeenCalled()
      expect(stages).toHaveLength(count + 1)
      expect(stages.at(-1)?.kind).toBe(kind)
    })
  }
  return {
    session,
    send,
    done,
    publish,
    clearDraft,
    deleteDraft,
    release,
    draft,
    stages,
  }
}

function result(id: number) {
  const point = createPointApiObject({ id, x: id, y: id })
  const segment = createLineApiObject({ id: id + 1, start: 1, end: id })
  return {
    kclSource: { text: 'line ' + id },
    sceneGraphDelta: createSceneGraphDelta([point, segment], [id, id + 1]),
    checkpointId: id,
  }
}

it('tracks each draft, commits checkpoints once and continues on movement', async () => {
  const rust = createMockRustContext()
  vi.spyOn(rust, 'addSegment').mockResolvedValue(result(1))
  vi.spyOn(rust, 'editSegments').mockResolvedValue(result(1))
  vi.spyOn(rust, 'chainSegment').mockResolvedValue(result(3))
  const { session, send, done, publish, clearDraft, deleteDraft, stages } =
    start(rust)
  expect(stages).toEqual([{ kind: 'point' }])
  await send({ type: 'add point', data: [1, 1] }, 'endpoint')
  expect(stages.at(-1)).toEqual({ kind: 'endpoint', id: 1 })
  await send({ type: 'add point', data: [1, 1] }, 'endpoint')
  expect(publish).toHaveBeenCalledOnce()
  await send({ type: 'add point', data: [2, 3] }, 'continue')
  expect(clearDraft).toHaveBeenCalledOnce()
  expect(publish).toHaveBeenLastCalledWith(
    expect.objectContaining({ checkpointId: 1 }),
    true
  )
  await send({ type: 'start next draft line', data: [5, 3] }, 'endpoint')
  expect(stages.at(-1)).toEqual({ kind: 'endpoint', id: 3 })
  await send({ type: 'escape' }, 'point')
  expect(deleteDraft).toHaveBeenCalledOnce()
  expect(publish.mock.calls.map(([, commit]) => commit)).toEqual([
    false,
    true,
    false,
  ])
  session.send({ type: 'escape' })
  await vi.waitFor(() => expect(done).toHaveBeenCalledOnce())
})

it('ignores duplicate clicks during native work and suppresses results after interruption', async () => {
  const native = Promise.withResolvers<SketchEdit & { checkpointId: number }>()
  const rust = createMockRustContext()
  const add = vi.spyOn(rust, 'addSegment').mockReturnValue(native.promise)
  const { session, release, publish, stages } = start(rust)
  session.send({ type: 'add point', data: [1, 1] })
  session.send({ type: 'add point', data: [2, 2] })
  await vi.waitFor(() => expect(add).toHaveBeenCalledOnce())
  const disposed = session.interrupt()
  native.resolve(result(1))
  await disposed
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(release).toHaveBeenCalledOnce()
  expect(stages).toHaveLength(1)
  expect(publish).not.toHaveBeenCalled()
})

it('discards an outstanding draft before switching tools', async () => {
  const rust = createMockRustContext()
  vi.spyOn(rust, 'addSegment').mockResolvedValue(result(1))
  const { send, session, done, deleteDraft } = start(rust)
  await send({ type: 'add point', data: [1, 1] }, 'endpoint')
  session.send({ type: 'unequip' })
  await vi.waitFor(() => expect(done).toHaveBeenCalledOnce())
  expect(deleteDraft).toHaveBeenCalledOnce()
})
it.each([
  {
    targetName: 'origin',
    coincidentSegments: [1, 'ORIGIN'],
    snapTarget: { type: ORIGIN_TARGET },
    expectedState: 'continue',
  },
  {
    targetName: 'another non-origin point',
    coincidentSegments: [1, 99],
    snapTarget: { type: 'point', id: 99 },
    targetObjects: [
      createPointApiObject({ id: 99, x: 5, y: 5, owner: 100 }),
      createPointApiObject({ id: 101, x: 10, y: 5, owner: 100 }),
      createLineApiObject({ id: 100, start: 99, end: 101 }),
    ],
    expectedState: 'point',
  },
  {
    targetName: 'another real point at the origin',
    coincidentSegments: [1, 99],
    snapTarget: { type: 'point', id: 99 },
    targetObjects: [
      createPointApiObject({ id: 99, x: 0, y: 0, owner: 100 }),
      createPointApiObject({ id: 101, x: 10, y: 0, owner: 100 }),
      createLineApiObject({ id: 100, start: 99, end: 101 }),
    ],
    expectedState: 'point',
  },
  {
    targetName: 'a line',
    coincidentSegments: [1, 99],
    snapTarget: { type: 'line', id: 99 },
    targetObjects: [
      createPointApiObject({ id: 20, x: 0, y: 0 }),
      createPointApiObject({ id: 21, x: 10, y: 0 }),
      createLineApiObject({ id: 99, start: 20, end: 21 }),
    ],
    expectedState: 'continue',
  },
] as const)(
  'should transition to $expectedState when snapping the next point coincident to $targetName',
  async ({
    coincidentSegments,
    snapTarget,
    targetObjects = [],
    expectedState,
  }) => {
    const pointObj = createPointApiObject({ id: 1, x: 10, y: 20 })
    const lineObj = createLineApiObject({ id: 2, start: 1, end: 1 })
    const coincidentConstraint = {
      id: 10,
      kind: {
        type: 'Constraint',
        constraint: {
          type: 'Coincident',
          segments: [...coincidentSegments],
        },
      },
      label: '',
      comments: '',
      artifact_id: '0',
      source: { type: 'Simple', range: [0, 0, 0], node_path: null },
    } satisfies ApiObject

    const rustContext = createMockRustContext()

    // eslint-disable-next-line @typescript-eslint/unbound-method
    const addSegmentMock = vi.mocked(rustContext.addSegment)
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const editSegmentsMock = vi.mocked(rustContext.editSegments)
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const addConstraintMock = vi.mocked(rustContext.addConstraint)

    addSegmentMock.mockResolvedValue({
      kclSource: { text: 'line' },
      sceneGraphDelta: createSceneGraphDelta([pointObj, lineObj], [1, 2]),
      checkpointId: null,
    })
    editSegmentsMock.mockResolvedValue({
      kclSource: { text: 'line' },
      sceneGraphDelta: createSceneGraphDelta(
        [pointObj, lineObj, ...targetObjects],
        [1]
      ),
      checkpointId: null,
    })
    addConstraintMock.mockResolvedValue({
      kclSource: { text: 'line' },
      sceneGraphDelta: createSceneGraphDelta(
        [pointObj, lineObj, ...targetObjects, coincidentConstraint],
        [10]
      ),
      checkpointId: null,
    })

    const { session, send } = start(rustContext)
    await send({ type: 'add point', data: [10, 20] }, 'endpoint')
    await send(
      { type: 'add point', data: [0, 0], id: 1, snapTarget },
      expectedState
    )
    await session.dispose()
  }
)

it('waits for an outstanding preview before committing the final click', async () => {
  const preview = Promise.withResolvers<undefined>()
  const rust = createMockRustContext()
  vi.spyOn(rust, 'addSegment').mockResolvedValue(result(1))
  const commit = vi.spyOn(rust, 'editSegments').mockResolvedValue(result(1))
  const { send, session, stages } = start(rust, preview.promise)
  await send({ type: 'add point', data: [1, 1] }, 'endpoint')
  session.send({ type: 'add point', data: [5, 8] })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(commit).not.toHaveBeenCalled()
  preview.resolve(undefined)
  await vi.waitFor(() => expect(stages.at(-1)?.kind).toBe('continue'))
  expect(commit).toHaveBeenCalledOnce()
  await session.dispose()
})

it('keeps an orientation constraint in the draft until cancellation', async () => {
  const rust = createMockRustContext()
  vi.spyOn(rust, 'addSegment').mockResolvedValue(result(1))
  const constraint: ApiObject = {
    id: 10,
    kind: { type: 'Constraint', constraint: { type: 'Horizontal', line: 2 } },
    label: '',
    comments: '',
    artifact_id: '0',
    source: { type: 'Simple', range: [0, 0, 0], node_path: null },
  }
  vi.spyOn(rust, 'addConstraint').mockResolvedValue({
    ...result(1),
    sceneGraphDelta: createSceneGraphDelta([constraint], [10]),
  })
  const { send, session, draft, deleteDraft, publish } = start(rust)
  await send({ type: 'add point', data: [2, 1] }, 'endpoint')
  await send(
    {
      type: 'constrain draft segment',
      data: {
        draftEntities: { segmentIds: [1, 2], constraintIds: [] },
        plan: {
          deleteConstraintIds: [],
          constraint: { type: 'Horizontal', line: 2 },
        },
      },
    },
    'endpoint'
  )
  expect(draft).toHaveBeenLastCalledWith({
    segmentIds: [1, 2],
    constraintIds: [10],
  })
  expect(publish).toHaveBeenLastCalledWith(expect.anything(), false)
  await send({ type: 'escape' }, 'point')
  expect(deleteDraft).toHaveBeenCalledOnce()
  await session.dispose()
})
