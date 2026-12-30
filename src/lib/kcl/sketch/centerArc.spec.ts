import { startSketchTool } from '@src/lib/kcl/sketch/workflow'
import { scenePicks } from '@src/lib/kcl/sketch/scenePicks'
import { segmentUtilsMap } from '@src/machines/sketchSolve/segments'
import {
  getBestSnappingCandidate,
  updateToolSnappingPreview,
} from '@src/machines/sketchSolve/tools/toolSnappingUtils'
import type {
  ApiObject,
  SceneGraphDelta,
} from '@rust/kcl-lib/bindings/FrontendApi'
import { emptyOperationsByModule } from '@src/lang/wasm'
import {
  createArc,
  finalizeArc,
  getArcPointIdsForSegment,
  projectPointOntoArcRadius,
  centerArc,
} from '@src/lib/kcl/sketch/centerArc'
import {
  createMockSceneInfra,
  createMockKclManager,
  createMockRustContext,
} from '@src/machines/sketchSolve/tools/sketchToolTestUtils'
import { describe, expect, it, vi } from 'vitest'
// Helper to create a minimal valid SceneGraphDelta for testing
function createSceneGraphDelta(
  objects: Array<ApiObject>,
  newObjectIds: number[] = []
): SceneGraphDelta {
  const objectsArray: Array<ApiObject> = []
  for (const obj of objects) {
    objectsArray[obj.id] = obj
  }

  return {
    new_graph: {
      project: 0,
      file: 0,
      version: 0,
      objects: objectsArray,
      settings: {
        highlight_edges: false,
        enable_ssao: false,
        show_grid: false,
        replay: null,
        project_directory: null,
        current_file: null,
        fixed_size_grid: true,
        geometry_only: false,
      },
      sketch_mode: null,
    },
    new_objects: newObjectIds,
    invalidates_ids: false,
    exec_outcome: {
      issues: [],
      variables: {},
      operations: emptyOperationsByModule(),
      artifactGraph: { map: {}, itemCount: 0 },
      namedViews: null,
      filenames: {},
      defaultPlanes: null,
      refactorMetadata: [],
      engineSceneGeneration: 0,
    },
  }
}

// Helper to create a Point ApiObject
function createPointApiObject({
  id,
  x = 0,
  y = 0,
}: {
  id: number
  x?: number
  y?: number
}): ApiObject {
  return {
    id,
    kind: {
      type: 'Segment',
      segment: {
        type: 'Point',
        position: {
          x: { value: x, units: 'Mm' },
          y: { value: y, units: 'Mm' },
        },
        ctor: null,
        owner: null,
        freedom: 'Free',
        constraints: [],
      },
    },
    label: '',
    comments: '',
    artifact_id: '0',
    source: { type: 'Simple', range: [0, 0, 0], node_path: null },
  }
}

// Helper to create an Arc ApiObject
function createArcApiObject({
  id,
  center,
  start,
  end,
  startX = 0,
  startY = 0,
}: {
  id: number
  center: number
  start: number
  end: number
  startX?: number
  startY?: number
}): ApiObject {
  return {
    id,
    kind: {
      type: 'Segment',
      segment: {
        type: 'Arc',
        center,
        start,
        end,
        ctor: {
          type: 'Arc',
          center: {
            x: { type: 'Var', value: 0, units: 'Mm' },
            y: { type: 'Var', value: 0, units: 'Mm' },
          },
          start: {
            x: { type: 'Var', value: startX, units: 'Mm' },
            y: { type: 'Var', value: startY, units: 'Mm' },
          },
          end: {
            x: { type: 'Var', value: 0, units: 'Mm' },
            y: { type: 'Var', value: 0, units: 'Mm' },
          },
        },
        ctor_applicable: false,
        construction: false,
      },
    },
    label: '',
    comments: '',
    artifact_id: '0',
    source: { type: 'Simple', range: [0, 0, 0], node_path: null },
  }
}

function createArcFinalizationFixture(checkpointId?: number) {
  const rustContext = createMockRustContext()
  const kclManager = createMockKclManager()
  const editSegmentsSpy = vi.spyOn(rustContext, 'editSegments')
  const addConstraintSpy = vi.spyOn(rustContext, 'addConstraint')
  const currentArc = createArcApiObject({
    id: 4,
    center: 1,
    start: 2,
    end: 3,
    startX: 10,
    startY: 0,
  })
  const inputSceneGraphDelta = createSceneGraphDelta(
    [
      createPointApiObject({ id: 1, x: 0, y: 0 }),
      createPointApiObject({ id: 2, x: 10, y: 0 }),
      createPointApiObject({ id: 3, x: 10, y: 0 }),
      currentArc,
    ],
    [1, 2, 3, 4]
  )
  const editResult = {
    kclSource: { text: 'edit' },
    sceneGraphDelta: createSceneGraphDelta(
      [
        createPointApiObject({ id: 1, x: 0, y: 0 }),
        createPointApiObject({ id: 2, x: 10, y: 0 }),
        createPointApiObject({ id: 3, x: 0, y: 10 }),
        currentArc,
      ],
      [4]
    ),
    ...(checkpointId === undefined ? {} : { checkpointId }),
  }
  editSegmentsSpy.mockResolvedValue(editResult)

  return {
    rustContext,
    kclManager,
    editSegmentsSpy,
    addConstraintSpy,
    inputSceneGraphDelta,
    editResult,
  }
}

describe('Center Arc', () => {
  describe('getArcPointIdsForSegment', () => {
    it('returns center, start, and end point ids for the active draft arc', () => {
      const centerPoint = createPointApiObject({ id: 1, x: 0, y: 0 })
      const startPoint = createPointApiObject({ id: 2, x: 10, y: 0 })
      const endPoint = createPointApiObject({ id: 3, x: 0, y: 10 })
      const arcObj = createArcApiObject({
        id: 4,
        center: 1,
        start: 2,
        end: 3,
      })
      const sceneGraphDelta = createSceneGraphDelta([
        centerPoint,
        startPoint,
        endPoint,
        arcObj,
      ])

      expect(
        getArcPointIdsForSegment(sceneGraphDelta.new_graph.objects, 4)
      ).toEqual([1, 2, 3])
    })
  })

  describe('projectPointOntoArcRadius', () => {
    it('should project a point onto the circle defined by center and start', () => {
      const center: [number, number] = [0, 0]
      const start: [number, number] = [10, 0] // radius = 10
      const end: [number, number] = [20, 0] // further out

      const result = projectPointOntoArcRadius({ center, start, end })

      // Should normalize to radius 10, preserving direction
      expect(result[0]).toBeCloseTo(10, 5)
      expect(result[1]).toBeCloseTo(0, 5)
    })

    it('should preserve radius when end point is at different angle', () => {
      const center: [number, number] = [0, 0]
      const start: [number, number] = [10, 0] // radius = 10, angle = 0
      const end: [number, number] = [0, 20] // angle = 90 degrees

      const result = projectPointOntoArcRadius({ center, start, end })

      // Should be at radius 10, angle 90 degrees
      expect(result[0]).toBeCloseTo(0, 5)
      expect(result[1]).toBeCloseTo(10, 5)

      // Verify radius is preserved
      const radius = Math.sqrt(result[0] ** 2 + result[1] ** 2)
      expect(radius).toBeCloseTo(10, 5)
    })

    it('should handle end point closer than start radius', () => {
      const center: [number, number] = [0, 0]
      const start: [number, number] = [10, 0] // radius = 10
      const end: [number, number] = [5, 0] // closer in

      const result = projectPointOntoArcRadius({ center, start, end })

      // Should normalize to radius 10
      expect(result[0]).toBeCloseTo(10, 5)
      expect(result[1]).toBeCloseTo(0, 5)
    })

    it('should handle degenerate radius (start at center)', () => {
      const center: [number, number] = [0, 0]
      const start: [number, number] = [0, 0] // degenerate
      const end: [number, number] = [10, 20]

      const result = projectPointOntoArcRadius({ center, start, end })

      // Should return raw end point when radius is degenerate
      expect(result[0]).toBe(10)
      expect(result[1]).toBe(20)
    })

    it('should handle mouse at center (end at center)', () => {
      const center: [number, number] = [0, 0]
      const start: [number, number] = [10, 0] // radius = 10, angle = 0
      const end: [number, number] = [0, 0] // at center

      const result = projectPointOntoArcRadius({ center, start, end })

      // Should preserve angle from start
      expect(result[0]).toBeCloseTo(10, 5)
      expect(result[1]).toBeCloseTo(0, 5)
    })

    it('should handle arbitrary angles correctly', () => {
      const center: [number, number] = [5, 5]
      const start: [number, number] = [15, 5] // radius = 10, angle = 0
      const end: [number, number] = [5, 15] // angle = 90 degrees

      const result = projectPointOntoArcRadius({ center, start, end })

      // Should be at radius 10 from center, angle 90 degrees
      expect(result[0]).toBeCloseTo(5, 5)
      expect(result[1]).toBeCloseTo(15, 5)

      // Verify radius is preserved
      const dx = result[0] - center[0]
      const dy = result[1] - center[1]
      const radius = Math.sqrt(dx ** 2 + dy ** 2)
      expect(radius).toBeCloseTo(10, 5)
    })
  })

  describe('snap constraints', () => {
    it('creates a coincident constraint for the snapped center point only during draft creation', async () => {
      const rustContext = createMockRustContext()
      const kclManager = createMockKclManager()
      const addConstraintSpy = vi.spyOn(rustContext, 'addConstraint')
      const centerPoint = createPointApiObject({ id: 1, x: 0, y: 0 })
      const startPoint = createPointApiObject({ id: 2, x: 10, y: 0 })
      const endPoint = createPointApiObject({ id: 3, x: 10, y: 0 })
      const arcObj = createArcApiObject({
        id: 4,
        center: 1,
        start: 2,
        end: 3,
      })
      ;(rustContext.addSegment as any).mockResolvedValue({
        kclSource: { text: 'arc' },
        sceneGraphDelta: createSceneGraphDelta(
          [centerPoint, startPoint, endPoint, arcObj],
          [1, 2, 3, 4]
        ),
      })
      ;(rustContext.addConstraint as any).mockResolvedValueOnce({
        kclSource: { text: 'center-snap' },
        sceneGraphDelta: createSceneGraphDelta([], [10]),
      })

      const result = await createArc({
        centerPoint: [0, 0],
        startPoint: [10, 0],
        centerSnapTarget: { type: 'origin' },
        rustContext,
        fileSettings: kclManager.fileSettings,
        sketchId: 7,
      })

      expect(addConstraintSpy).toHaveBeenNthCalledWith(
        1,
        0,
        7,
        {
          type: 'Coincident',
          segments: [1, 'ORIGIN'],
        },
        expect.anything()
      )
      expect(result).toEqual({
        kclSource: { text: 'center-snap' },
        sceneGraphDelta: {
          ...createSceneGraphDelta([], [10]),
          new_objects: [1, 2, 3, 4, 10],
        },
      })
    })

    it.each<[string, boolean, number[]]>([
      ['unswapped', false, [1, 2]],
      ['clockwise', true, [1, 2]],
    ])(
      'anchors the center and radius-defining endpoint when finalizing a %s arc without snaps',
      async (_name, arcIsSwapped, expectedAnchorIds) => {
        const {
          rustContext,
          kclManager,
          editSegmentsSpy,
          inputSceneGraphDelta,
          editResult,
        } = createArcFinalizationFixture()

        const result = await finalizeArc({
          arcId: 4,
          centerPoint: [0, 0],
          endPoint: [0, 10],
          sceneGraphDelta: inputSceneGraphDelta,
          rustContext,
          fileSettings: kclManager.fileSettings,
          sketchId: 7,
          clockwise: arcIsSwapped,
        })

        expect(editSegmentsSpy).toHaveBeenCalledWith(
          0,
          7,
          [
            {
              id: 4,
              ctor: expect.objectContaining({
                type: 'Arc',
                direction: arcIsSwapped ? 'cw' : 'ccw',
              }),
            },
          ],
          expect.anything(),
          true,
          expectedAnchorIds
        )
        expect(result).toEqual(editResult)
      }
    )

    it('checkpoints the final edit directly when endpoints only snap to the grid', async () => {
      const {
        rustContext,
        kclManager,
        editSegmentsSpy,
        addConstraintSpy,
        inputSceneGraphDelta,
        editResult,
      } = createArcFinalizationFixture(42)

      const result = await finalizeArc({
        arcId: 4,
        centerPoint: [0, 0],
        endPoint: [0, 10],
        sceneGraphDelta: inputSceneGraphDelta,
        startSnapTarget: { type: 'grid' },
        endSnapTarget: { type: 'grid' },
        rustContext,
        fileSettings: kclManager.fileSettings,
        sketchId: 7,
        clockwise: false,
      })

      expect(editSegmentsSpy.mock.calls[0]?.[4]).toBe(true)
      expect(addConstraintSpy).not.toHaveBeenCalled()
      expect(result).toEqual(editResult)
    })

    it('queues only constraint-bearing targets after a grid-snapped endpoint', async () => {
      const {
        rustContext,
        kclManager,
        editSegmentsSpy,
        addConstraintSpy,
        inputSceneGraphDelta,
      } = createArcFinalizationFixture()
      addConstraintSpy.mockResolvedValue({
        kclSource: { text: 'point-snap' },
        sceneGraphDelta: createSceneGraphDelta([], [20]),
      })

      await finalizeArc({
        arcId: 4,
        centerPoint: [0, 0],
        endPoint: [0, 10],
        sceneGraphDelta: inputSceneGraphDelta,
        startSnapTarget: { type: 'grid' },
        endSnapTarget: { type: 'point', id: 99 },
        rustContext,
        fileSettings: kclManager.fileSettings,
        sketchId: 7,
        clockwise: false,
      })

      expect(editSegmentsSpy.mock.calls[0]?.[4]).toBe(false)
      expect(addConstraintSpy).toHaveBeenCalledTimes(1)
      expect(addConstraintSpy).toHaveBeenCalledWith(
        0,
        7,
        {
          type: 'Coincident',
          segments: [3, 99],
        },
        expect.anything(),
        true
      )
    })

    it('adds coincident constraints to stable endpoints when finalizing a clockwise arc', async () => {
      const rustContext = createMockRustContext()
      const kclManager = createMockKclManager()
      const addConstraintSpy = vi.spyOn(rustContext, 'addConstraint')
      const currentArc = createArcApiObject({
        id: 4,
        center: 1,
        start: 2,
        end: 3,
        startX: 10,
        startY: 0,
      })
      const inputSceneGraphDelta = createSceneGraphDelta(
        [
          createPointApiObject({ id: 1, x: 0, y: 0 }),
          createPointApiObject({ id: 2, x: 10, y: 0 }),
          createPointApiObject({ id: 3, x: 10, y: 0 }),
          currentArc,
        ],
        [1, 2, 3, 4]
      )
      const editedArc = createArcApiObject({
        id: 4,
        center: 1,
        start: 2,
        end: 3,
        startX: 10,
        startY: 0,
      })
      ;(rustContext.editSegments as any).mockResolvedValue({
        kclSource: { text: 'edit' },
        sceneGraphDelta: createSceneGraphDelta(
          [
            createPointApiObject({ id: 1, x: 0, y: 0 }),
            createPointApiObject({ id: 2, x: 10, y: 0 }),
            createPointApiObject({ id: 3, x: 0, y: 10 }),
            editedArc,
          ],
          [4]
        ),
      })
      ;(rustContext.addConstraint as any)
        .mockResolvedValueOnce({
          kclSource: { text: 'start-snap' },
          sceneGraphDelta: createSceneGraphDelta([], [20]),
        })
        .mockResolvedValueOnce({
          kclSource: { text: 'end-snap' },
          sceneGraphDelta: createSceneGraphDelta([], [21]),
        })

      const result = await finalizeArc({
        arcId: 4,
        centerPoint: [0, 0],
        endPoint: [0, 10],
        sceneGraphDelta: inputSceneGraphDelta,
        startSnapTarget: { type: 'point', id: 77 },
        endSnapTarget: { type: 'point', id: 99 },
        rustContext,
        fileSettings: kclManager.fileSettings,
        sketchId: 7,
        clockwise: true,
      })

      expect(addConstraintSpy).toHaveBeenNthCalledWith(
        1,
        0,
        7,
        {
          type: 'Coincident',
          segments: [2, 77],
        },
        expect.anything()
      )
      expect(addConstraintSpy).toHaveBeenNthCalledWith(
        2,
        0,
        7,
        {
          type: 'Coincident',
          segments: [3, 99],
        },
        expect.anything(),
        true
      )
      expect(result).toEqual({
        kclSource: { text: 'end-snap' },
        sceneGraphDelta: {
          ...createSceneGraphDelta([], [21]),
          new_objects: [4, 20, 21],
        },
        checkpointId: null,
      })
    })

    it('adds the deferred second-click snap to the start endpoint when the arc stays unswapped', async () => {
      const rustContext = createMockRustContext()
      const kclManager = createMockKclManager()
      const addConstraintSpy = vi.spyOn(rustContext, 'addConstraint')
      const currentArc = createArcApiObject({
        id: 4,
        center: 1,
        start: 2,
        end: 3,
        startX: 10,
        startY: 0,
      })
      const inputSceneGraphDelta = createSceneGraphDelta(
        [
          createPointApiObject({ id: 1, x: 0, y: 0 }),
          createPointApiObject({ id: 2, x: 10, y: 0 }),
          createPointApiObject({ id: 3, x: 10, y: 0 }),
          currentArc,
        ],
        [1, 2, 3, 4]
      )
      ;(rustContext.editSegments as any).mockResolvedValue({
        kclSource: { text: 'edit' },
        sceneGraphDelta: createSceneGraphDelta(
          [
            createPointApiObject({ id: 1, x: 0, y: 0 }),
            createPointApiObject({ id: 2, x: 10, y: 0 }),
            createPointApiObject({ id: 3, x: 0, y: 10 }),
            currentArc,
          ],
          [4]
        ),
      })
      ;(rustContext.addConstraint as any).mockResolvedValue({
        kclSource: { text: 'start-snap' },
        sceneGraphDelta: createSceneGraphDelta([], [30]),
      })

      const result = await finalizeArc({
        arcId: 4,
        centerPoint: [0, 0],
        endPoint: [0, 10],
        sceneGraphDelta: inputSceneGraphDelta,
        startSnapTarget: { type: 'point', id: 77 },
        rustContext,
        fileSettings: kclManager.fileSettings,
        sketchId: 7,
        clockwise: false,
      })

      expect(addConstraintSpy).toHaveBeenCalledWith(
        0,
        7,
        {
          type: 'Coincident',
          segments: [2, 77],
        },
        expect.anything(),
        true
      )
      expect(result).toEqual({
        kclSource: { text: 'start-snap' },
        sceneGraphDelta: {
          ...createSceneGraphDelta([], [30]),
          new_objects: [4, 30],
        },
        checkpointId: null,
      })
    })
  })
})

vi.mock('@src/machines/sketchSolve/tools/toolSnappingUtils', () => ({
  clearToolSnappingState: vi.fn(),
  getBestSnappingCandidate: vi.fn(),
  sendHoveredSnappingCandidate: vi.fn(),
  updateToolSnappingPreview: vi.fn(),
}))

it.each(['grid', 'point'] as const)(
  'filters %s snapping during a fixed-radius sweep and discards the draft on Escape',
  async (kind) => {
    const { rustContext, editSegmentsSpy, inputSceneGraphDelta } =
      createArcFinalizationFixture()
    vi.spyOn(rustContext, 'addSegment').mockResolvedValue({
      kclSource: { text: 'draft' },
      sceneGraphDelta: inputSceneGraphDelta,
    })
    const remove = vi
      .spyOn(segmentUtilsMap.ArcSegment, 'removePreviewCircle')
      .mockImplementation(() => {})
    const sceneInfra = createMockSceneInfra()
    const host = {
      sceneInfra,
      rustContext,
      fileSettings: createMockKclManager().fileSettings,
      sketchId: 0,
      report: vi.fn(),
      draft: vi.fn(),
      clearDraft: vi.fn(),
      deleteDraft: vi.fn(),
      publish: vi.fn(),
    }
    const done = vi.fn()
    const listen = vi.fn(scenePicks(host, {}))
    const session = startSketchTool(centerArc, host, listen, done)
    try {
      session.send({ type: 'add point', data: [0, 0] })
      await vi.waitFor(() =>
        expect(listen.mock.lastCall?.[0].kind).toBe('preview')
      )
      expect(host.draft).not.toHaveBeenCalled()
      session.send({ type: 'add point', data: [10, 0] })
      await vi.waitFor(() =>
        expect(host.draft).toHaveBeenCalledWith({
          segmentIds: [1, 2, 3, 4],
          constraintIds: [],
        })
      )
      expect(remove).toHaveBeenCalledOnce()
      const candidate = {
        target:
          kind === 'grid'
            ? { type: 'grid' as const }
            : { type: 'point' as const, id: 99 },
        distance: 0,
        position: [2, 2] as [number, number],
      }
      vi.mocked(getBestSnappingCandidate).mockReturnValueOnce(candidate)
      const move = vi.mocked(sceneInfra.setCallbacks).mock.lastCall?.[0]
        .onMove as (arg: unknown) => Promise<void>
      await move({
        intersectionPoint: { twoD: { x: 9, y: 4 } },
        mouseEvent: new MouseEvent('mousemove'),
      })
      const [x, y] = kind === 'grid' ? [9, 4] : [2, 2]
      const scale = 10 / Math.hypot(x, y)
      expect(editSegmentsSpy.mock.calls[0][2]).toMatchObject([
        {
          id: 4,
          ctor: {
            end: {
              x: { value: expect.closeTo(x * scale) },
              y: { value: expect.closeTo(y * scale) },
            },
          },
        },
      ])
      expect(updateToolSnappingPreview).toHaveBeenLastCalledWith({
        sceneInfra,
        target: kind === 'grid' ? null : candidate,
      })
      session.send({ type: 'escape' })
      await vi.waitFor(() => expect(done).toHaveBeenCalledOnce())
      expect(host.deleteDraft).toHaveBeenCalledOnce()
      expect(host.publish).not.toHaveBeenCalledWith(expect.anything(), true)
      expect(host.report).not.toHaveBeenCalled()
    } finally {
      await session.dispose()
      remove.mockRestore()
    }
  }
)
