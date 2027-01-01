import type { Artifact, ArtifactGraph } from '@src/lang/wasm'
import type { Selections } from '@src/machines/modelingSharedTypes'
import type { ApiObject } from '@rust/kcl-lib/bindings/FrontendApi'
import { createKclManagerTestHarness } from '@src/lang/testHelpers/kclManagerTestHarness'
import { topLevelRange } from '@src/lang/util'
import { sketchSolveMachine } from '@src/machines/sketchSolve/sketchSolveDiagram'
import {
  buildSegmentCtorFromObject,
  deleteDraftEntities,
  isSketchBlockSelected,
  sendToActorIfActive,
  setDraftEntities,
  updateHoveredId,
  updateSelectedCodeHighlight,
  updateSelectedIds,
  updateSelectedIdsFromCodeSelection,
  updateSketchOutcome,
} from '@src/machines/sketchSolve/sketchSolveImpl'
import { getSketchSolveBlockingIssues } from '@src/machines/sketchSolve/sketchSolveErrors'
import {
  createControlPointSplineApiObject,
  createLineApiObject,
  createMockRustContext,
  createPointApiObject,
  createSceneGraphDelta,
} from '@src/machines/sketchSolve/tools/sketchToolTestUtils'
import toast from 'react-hot-toast'
import { describe, expect, test, vi } from 'vitest'
import { createActor } from 'xstate'

test.each([
  'replaced',
  'removed',
  'missing parent',
  'forwarded block',
] as const)(
  'resolves cached sketch selections against the live artifact graph (%s)',
  (change) => {
    const codeRef = {
      range: [0, 10, 0] as [number, number, number],
      pathToNode: [],
      nodePath: { steps: [] },
    }
    const selected: Artifact = {
      type: 'segment',
      id: 'segment',
      pathId: 'old-path',
      edgeIds: [],
      commonSurfaceIds: [],
      codeRef,
    }
    const selection: Selections = {
      otherSelections: [],
      graphSelections: [{ artifact: selected, codeRef }],
    }
    const graph: ArtifactGraph = new Map()
    graph.set('sketch', {
      type: 'sketchBlock',
      id: 'sketch',
      codeRef,
      planeId: 'plane',
      sketchId: 7,
      visualEditingDisabled: change === 'forwarded block',
    })
    if (change !== 'removed')
      graph.set('segment', { ...selected, pathId: 'new-path' })
    if (change === 'replaced' || change === 'forwarded block')
      graph.set('new-path', {
        type: 'path',
        subType: 'sketch',
        id: 'new-path',
        codeRef,
        planeId: 'plane',
        segIds: ['segment'],
        trajectorySweepId: null,
        consumed: false,
        sketchBlockId: 'sketch',
      })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(isSketchBlockSelected(selection, graph)).toBe(
        change === 'replaced'
      )
      expect(log).not.toHaveBeenCalled()
    } finally {
      log.mockRestore()
    }
  }
)

function createSketchApiObject(id: number) {
  return {
    id,
    kind: {
      type: 'Sketch',
      args: { on: { default: 'xy' } },
      constraints: [],
      plane: 8,
      segments: [],
    },
    label: '',
    comments: '',
    artifact_id: '0',
    source: { type: 'Simple', range: [0, 0, 0], node_path: null },
  } as const
}

// This has to be an integration test because sketchSolveImpl has a dependency tracing back to WASM,
// even though this function doesn't directly use it.
describe('updateSelectedIds', () => {
  test('replaces the existing selection when requested', () => {
    const result = updateSelectedIds({
      context: {
        selectedIds: [3, 4, 10],
        duringAreaSelectIds: [],
      },
      event: {
        type: 'update selected ids',
        data: {
          selectedIds: [10],
          replaceExistingSelection: true,
        },
      },
    } as any)

    expect(result.selectedIds).toEqual([10])
  })
})

test('only legacy angle deprecations do not block sketch solve', () => {
  const sceneGraphDelta = createSceneGraphDelta([])
  const angleRange: [number, number, number] = [10, 20, 0]
  const filletWarning = {
    message: '`fillet(legacyMethod)` is deprecated as of KCL 2.0',
    severity: 'Warning',
    tag: 'Deprecated',
    sourceRange: [30, 40, 0],
  } as any
  const solverWarning = {
    message: 'Constraint solver failed to find a solution',
    severity: 'Warning',
    tag: 'None',
    sourceRange: [50, 60, 0],
  } as any
  sceneGraphDelta.exec_outcome.issues = [
    {
      message: '`angle` is deprecated as of KCL 2.0',
      severity: 'Warning',
      tag: 'Deprecated',
      sourceRange: angleRange,
    } as any,
    filletWarning,
    solverWarning,
  ]
  sceneGraphDelta.exec_outcome.refactorMetadata = [
    {
      kind: 'legacyAngle',
      data: {
        sourceRange: angleRange,
        sector: 1,
        inverse: false,
      },
    },
  ]

  expect(getSketchSolveBlockingIssues(sceneGraphDelta)).toEqual([
    filletWarning,
    solverWarning,
  ])
})

describe('buildSegmentCtorFromObject', () => {
  test('builds a control point spline ctor from linked control points', () => {
    const p1 = createPointApiObject({ id: 1, x: 0, y: 0 })
    const p2 = createPointApiObject({ id: 2, x: 10, y: 20 })
    const p3 = createPointApiObject({ id: 3, x: 20, y: 0 })
    const spline = createControlPointSplineApiObject({
      id: 4,
      controls: [1, 2, 3],
    })
    const objects = createSceneGraphDelta([p1, p2, p3, spline]).new_graph
      .objects

    expect(buildSegmentCtorFromObject(spline, objects)).toEqual({
      type: 'ControlPointSpline',
      points: [
        {
          x: { type: 'Var', value: 0, units: 'Mm' },
          y: { type: 'Var', value: 0, units: 'Mm' },
        },
        {
          x: { type: 'Var', value: 10, units: 'Mm' },
          y: { type: 'Var', value: 20, units: 'Mm' },
        },
        {
          x: { type: 'Var', value: 20, units: 'Mm' },
          y: { type: 'Var', value: 0, units: 'Mm' },
        },
      ],
      construction: false,
    })
  })
})

describe('updateSelectedIdsFromCodeSelection', () => {
  test('selects current-sketch objects whose source overlaps the editor selection', () => {
    const sketch = createSketchApiObject(0)
    const childPoint = createPointApiObject({ id: 1, owner: 2 })
    childPoint.source = {
      type: 'Simple',
      range: [10, 20, 0],
      node_path: null,
    }
    const line = createLineApiObject({ id: 2, start: 1, end: 4 })
    line.source = { type: 'Simple', range: [10, 20, 0], node_path: null }
    const standalonePoint = createPointApiObject({ id: 3 })
    standalonePoint.source = {
      type: 'Simple',
      range: [30, 40, 0],
      node_path: null,
    }

    const result = updateSelectedIdsFromCodeSelection({
      context: {
        sketchId: 0,
        selectedIds: [99],
        duringAreaSelectIds: [100],
        sketchExecOutcome: {
          sceneGraphDelta: createSceneGraphDelta([
            sketch as any,
            childPoint,
            line,
            standalonePoint,
          ]),
        },
      },
      event: {
        type: 'update selected ids from code selection',
        data: {
          ranges: [topLevelRange(15, 15), topLevelRange(35, 36)],
        },
      },
    } as any)

    expect(result.selectedIds).toEqual([2, 3])
    expect(result.duringAreaSelectIds).toEqual([])
  })
})

describe('updateSelectedCodeHighlight', () => {
  test('dispatches cursor selections at selected sketch object source ranges', () => {
    const dispatch = vi.fn()
    const firstLine = createLineApiObject({ id: 2, start: 0, end: 1 })
    firstLine.source = { type: 'Simple', range: [40, 102, 0], node_path: null }
    const secondLine = createLineApiObject({ id: 5, start: 1, end: 3 })
    secondLine.source = {
      type: 'Simple',
      range: [113, 177, 0],
      node_path: null,
    }

    updateSelectedCodeHighlight({
      context: {
        selectedIds: [5, 2],
        duringAreaSelectIds: [],
        sketchExecOutcome: {
          sceneGraphDelta: createSceneGraphDelta([firstLine, secondLine]),
        },
        kclManager: {
          code: 'x'.repeat(200),
          editorView: { dispatch },
        },
      },
    } as unknown as Parameters<typeof updateSelectedCodeHighlight>[0])

    expect(
      dispatch.mock.calls[0][0].selection.ranges.map(
        ({
          from,
          to,
          empty,
        }: {
          from: number
          to: number
          empty: boolean
        }) => ({
          from,
          to,
          empty,
        })
      )
    ).toEqual([
      { from: 102, to: 102, empty: true },
      { from: 177, to: 177, empty: true },
    ])
  })

  test('uses the child point source range for selected child points', () => {
    const dispatch = vi.fn()
    const point = createPointApiObject({ id: 2, owner: 5 })
    point.source = {
      type: 'Simple',
      range: [113, 177, 0],
      node_path: null,
    }
    const ownerLine = createLineApiObject({ id: 5, start: 2, end: 3 })
    ownerLine.source = { type: 'Simple', range: [10, 20, 0], node_path: null }

    updateSelectedCodeHighlight({
      context: {
        selectedIds: [2],
        duringAreaSelectIds: [],
        sketchExecOutcome: {
          sceneGraphDelta: createSceneGraphDelta([point, ownerLine]),
        },
        kclManager: {
          code: 'x'.repeat(200),
          editorView: { dispatch },
        },
      },
    } as unknown as Parameters<typeof updateSelectedCodeHighlight>[0])

    expect(dispatch.mock.calls[0][0].selection.ranges[0]).toMatchObject({
      from: 177,
      to: 177,
      empty: true,
    })
  })
})

describe('canceling a line draft', () => {
  test.each([
    { label: 'first snap', segments: [4, 5, 6], checkpoint: 0, restore: true },
    { label: 'chained line', segments: [6], checkpoint: 0, restore: false },
    { label: 'later edit', segments: [4, 5, 6], checkpoint: 1, restore: false },
    {
      label: 'no checkpoint',
      segments: [4, 5, 6],
      checkpoint: null,
      restore: false,
    },
  ])('$label', async ({ segments, checkpoint, restore }) => {
    const restored = {
      kclSource: { text: 'arc()' },
      sceneGraphDelta: createSceneGraphDelta([]),
    }
    const restoreSketchCheckpoint = vi.fn().mockResolvedValue(restored)
    const deleteObjects = vi.fn()
    const rustContext = {
      ...createMockRustContext(),
      restoreSketchCheckpoint,
      deleteObjects,
    }
    const kclManager = {
      currentSketchCheckpointId: checkpoint === null ? null : 0,
      code: 'arc1 = arc()',
    }
    const send = vi.fn()
    const args = {
      context: {
        sketchSolveToolName: 'lineTool',
        sketchExecOutcome: { sourceDelta: { text: kclManager.code } },
        kclManager,
        rustContext,
      },
      self: { getSnapshot: () => ({ status: 'active' }), send },
      event: {
        type: 'set draft entities',
        data: { segmentIds: segments, constraintIds: [7] },
      },
    } as unknown as Parameters<typeof setDraftEntities>[0]
    Object.assign(args.context, setDraftEntities(args))
    kclManager.currentSketchCheckpointId = checkpoint
    await deleteDraftEntities(args)

    if (restore) {
      expect(restoreSketchCheckpoint).toHaveBeenCalledWith(0)
      expect(deleteObjects).not.toHaveBeenCalled()
      expect(send).toHaveBeenCalledWith({
        type: 'update sketch outcome',
        data: {
          sourceDelta: restored.kclSource,
          sceneGraphDelta: restored.sceneGraphDelta,
          writeToDisk: false,
        },
      })
    } else {
      expect(restoreSketchCheckpoint).not.toHaveBeenCalled()
      expect(deleteObjects).toHaveBeenCalledOnce()
    }
  })
})

describe('sendToActorIfActive', () => {
  test('sends when the actor is active', () => {
    const send = vi.fn()
    const actor = {
      getSnapshot: () => ({ status: 'active' as const }),
      send,
    }

    const didSend = sendToActorIfActive(actor as any, { type: 'ping' })

    expect(didSend).toBe(true)
    expect(send).toHaveBeenCalledWith({ type: 'ping' })
  })

  test('does not send when the actor has stopped', () => {
    const send = vi.fn()
    const actor = {
      getSnapshot: () => ({ status: 'stopped' as const }),
      send,
    }

    const didSend = sendToActorIfActive(actor as any, { type: 'ping' })

    expect(didSend).toBe(false)
    expect(send).not.toHaveBeenCalled()
  })
})

describe('updateHoveredId', () => {
  test('highlights the hovered sketch object source range', () => {
    const setHighlightRange = vi.fn()
    const line = createLineApiObject({ id: 2, start: 0, end: 1 })
    line.source = { type: 'Simple', range: [10, 20, 0], node_path: null }

    const result = updateHoveredId({
      context: {
        sketchExecOutcome: {
          sceneGraphDelta: createSceneGraphDelta([line]),
        },
        kclManager: {
          setHighlightRange,
        },
      },
      event: {
        type: 'update hovered id',
        data: { hoveredId: 2 },
      },
    } as unknown as Parameters<typeof updateHoveredId>[0])

    expect(result.hoveredId).toBe(2)
    expect(setHighlightRange).toHaveBeenCalledWith([[10, 20, 0]])
  })

  test('highlights all ranges for a backtrace source ref', () => {
    const setHighlightRange = vi.fn()
    const line = createLineApiObject({ id: 2, start: 0, end: 1 })
    line.source = {
      type: 'BackTrace',
      ranges: [
        [[10, 20, 0], null],
        [[30, 40, 0], null],
      ],
    }

    updateHoveredId({
      context: {
        sketchExecOutcome: {
          sceneGraphDelta: createSceneGraphDelta([line]),
        },
        kclManager: {
          setHighlightRange,
        },
      },
      event: {
        type: 'update hovered id',
        data: { hoveredId: 2 },
      },
    } as unknown as Parameters<typeof updateHoveredId>[0])

    expect(setHighlightRange).toHaveBeenCalledWith([
      [10, 20, 0],
      [30, 40, 0],
    ])
  })

  test('uses named wall source ranges for hovered walls', () => {
    const setHighlightRange = vi.fn()
    const wall: ApiObject = {
      id: 2,
      kind: {
        type: 'Wall',
        id: 2,
        source: {
          solid: { range: [10, 20, 0], nodePath: null },
          sweep: { range: [10, 20, 0], nodePath: null },
          path: { range: [30, 40, 0], nodePath: null },
          segment: { range: [50, 60, 0], nodePath: null },
        },
      },
      label: '',
      comments: '',
      artifact_id: '0',
      source: {
        type: 'BackTrace',
        ranges: [[[100, 110, 0], null]],
      },
    }

    updateHoveredId({
      context: {
        sketchExecOutcome: {
          sceneGraphDelta: createSceneGraphDelta([wall]),
        },
        kclManager: {
          setHighlightRange,
        },
      },
      event: {
        type: 'update hovered id',
        data: { hoveredId: 2 },
      },
    } as unknown as Parameters<typeof updateHoveredId>[0])

    expect(setHighlightRange).toHaveBeenCalledWith([
      [10, 20, 0],
      [30, 40, 0],
      [50, 60, 0],
    ])
  })

  test('uses the child point source range for hovered child points', () => {
    const setHighlightRange = vi.fn()
    const point = createPointApiObject({ id: 2, owner: 5 })
    point.source = {
      type: 'Simple',
      range: [113, 177, 0],
      node_path: null,
    }
    const ownerLine = createLineApiObject({ id: 5, start: 2, end: 3 })
    ownerLine.source = { type: 'Simple', range: [10, 20, 0], node_path: null }

    updateHoveredId({
      context: {
        sketchExecOutcome: {
          sceneGraphDelta: createSceneGraphDelta([point, ownerLine]),
        },
        kclManager: {
          setHighlightRange,
        },
      },
      event: {
        type: 'update hovered id',
        data: { hoveredId: 2 },
      },
    } as unknown as Parameters<typeof updateHoveredId>[0])

    expect(setHighlightRange).toHaveBeenCalledWith([[113, 177, 0]])
  })

  test('clears the code highlight when no object is hovered', () => {
    const setHighlightRange = vi.fn()

    const result = updateHoveredId({
      context: {
        sketchExecOutcome: {
          sceneGraphDelta: createSceneGraphDelta([]),
        },
        kclManager: {
          setHighlightRange,
        },
      },
      event: {
        type: 'update hovered id',
        data: { hoveredId: null },
      },
    } as unknown as Parameters<typeof updateHoveredId>[0])

    expect(result.hoveredId).toBeNull()
    expect(setHighlightRange).toHaveBeenCalledWith([])
  })
})

describe('updateSketchOutcome', () => {
  test('syncs sketch solve operations into KclManager after an immediate editor update', () => {
    const setSketchSolveDiagnostics = vi.fn()
    const dispatch = vi.fn()
    const updateCodeEditor = vi.fn()
    const syncSketchSolveOutcome = vi.fn()
    const sceneGraphDelta = createSceneGraphDelta([])

    updateSketchOutcome({
      context: {
        kclManager: {
          code: 'old code',
          dispatch,
          setSketchSolveDiagnostics,
          updateCodeEditor,
          syncSketchSolveOutcome,
        },
        selectedIds: [],
        duringAreaSelectIds: [],
      },
      event: {
        type: 'update sketch outcome',
        data: {
          sourceDelta: { text: 'new code' },
          sceneGraphDelta,
        },
      },
    } as any)

    expect(updateCodeEditor).toHaveBeenCalledWith(
      'new code',
      {
        shouldExecute: false,
        shouldWriteToDisk: true,
        shouldAddToHistory: true,
      },
      expect.any(Object)
    )
    expect(syncSketchSolveOutcome).toHaveBeenCalledWith(
      'new code',
      sceneGraphDelta,
      { refreshLintDiagnostics: true }
    )
    expect(updateCodeEditor.mock.invocationCallOrder[0]).toBeLessThan(
      syncSketchSolveOutcome.mock.invocationCallOrder[0]
    )
  })

  test('does not rewrite the editor for direct CodeMirror execution outcomes', () => {
    const setSketchSolveDiagnostics = vi.fn()
    const dispatch = vi.fn()
    const updateCodeEditor = vi.fn()
    const syncSketchSolveOutcome = vi.fn()
    const sceneGraphDelta = createSceneGraphDelta([])

    updateSketchOutcome({
      context: {
        kclManager: {
          code: 'newer editor code',
          dispatch,
          setSketchSolveDiagnostics,
          updateCodeEditor,
          syncSketchSolveOutcome,
        },
        selectedIds: [],
        duringAreaSelectIds: [],
      },
      event: {
        type: 'update sketch outcome',
        data: {
          sourceDelta: { text: 'executed editor snapshot' },
          sceneGraphDelta,
          updateEditor: false,
          writeToDisk: false,
          addToHistory: false,
        },
      },
    } as unknown as Parameters<typeof updateSketchOutcome>[0])

    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(updateCodeEditor).not.toHaveBeenCalled()
    expect(syncSketchSolveOutcome).toHaveBeenCalledWith(
      'executed editor snapshot',
      sceneGraphDelta,
      { refreshLintDiagnostics: true }
    )
  })

  test('commits consecutive outcomes immediately with their matching editor, variables, and history checkpoints', async () => {
    const initialCode = '@settings(kclVersion = 3.0)\nx = 1\n'
    const { app, kclManager } = createKclManagerTestHarness(initialCode)
    await kclManager.wasmInstancePromise
    kclManager.updateCodeEditor(
      initialCode,
      {
        shouldClearHistory: true,
        shouldWriteToDisk: false,
        shouldAddToHistory: false,
      },
      { sketchCheckpointId: 1 }
    )
    const actor = createActor(sketchSolveMachine, {
      input: {
        kclManager,
        sketchId: 0,
        initialSceneGraphDelta: createSceneGraphDelta([]),
      },
    }).start()
    try {
      for (const checkpointId of [2, 3]) {
        const code = `@settings(kclVersion = 3.0)\nx = ${checkpointId}\n`
        const sceneGraphDelta = createSceneGraphDelta([])
        sceneGraphDelta.exec_outcome.variables = {
          x: { type: 'Number', value: checkpointId, ty: { type: 'Unknown' } },
        }
        actor.send({
          type: 'update sketch outcome',
          data: {
            sourceDelta: { text: code },
            sceneGraphDelta,
            checkpointId,
            writeToDisk: false,
            addToHistory: true,
          },
        })
        expect(kclManager.code).toBe(code)
        expect(kclManager.currentSketchCheckpointId).toBe(checkpointId)
        expect(kclManager.variables.x).toEqual({
          type: 'Number',
          value: checkpointId,
          ty: { type: 'Unknown' },
        })
        expect(
          actor.getSnapshot().context.sketchExecOutcome?.sceneGraphDelta
        ).toBe(sceneGraphDelta)
        expect(kclManager.undoDepth.peek()).toBeGreaterThan(0)
      }
      await Promise.resolve()
      expect(kclManager.code).toBe('@settings(kclVersion = 3.0)\nx = 3\n')
      expect(kclManager.currentSketchCheckpointId).toBe(3)
    } finally {
      actor.stop()
      await app.dispose()
    }
  })

  test('dispatches the scene update immediately for same-code checkpoint commits', () => {
    const setSketchSolveDiagnostics = vi.fn()
    const dispatch = vi.fn()
    const updateCodeEditor = vi.fn()
    const syncSketchSolveOutcome = vi.fn()
    const sceneGraphDelta = createSceneGraphDelta([])

    updateSketchOutcome({
      context: {
        kclManager: {
          code: 'last good preview',
          dispatch,
          setSketchSolveDiagnostics,
          updateCodeEditor,
          syncSketchSolveOutcome,
        },
        selectedIds: [],
        duringAreaSelectIds: [],
      },
      event: {
        type: 'update sketch outcome',
        data: {
          sourceDelta: { text: 'last good preview' },
          sceneGraphDelta,
          checkpointId: 42,
        },
      },
    } as any)

    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(updateCodeEditor).toHaveBeenCalledWith(
      'last good preview',
      {
        shouldExecute: false,
        shouldWriteToDisk: true,
        shouldAddToHistory: true,
      },
      expect.objectContaining({
        sketchCheckpointId: 42,
        effects: [],
      })
    )
    expect(syncSketchSolveOutcome).toHaveBeenCalledWith(
      'last good preview',
      sceneGraphDelta,
      { refreshLintDiagnostics: true }
    )
  })

  test('suppresses preview toasts while preserving exec outcome issues', () => {
    const toastErrorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '')
    try {
      const setSketchSolveDiagnostics = vi.fn()
      const dispatch = vi.fn()
      const updateCodeEditor = vi.fn()
      const syncSketchSolveOutcome = vi.fn()
      const sceneGraphDelta = createSceneGraphDelta([])
      sceneGraphDelta.exec_outcome.issues = [
        {
          message: 'Overlapping geometry',
          severity: 'Warning',
          sourceRange: [0, 0, 0],
        } as any,
      ]

      const result = updateSketchOutcome({
        context: {
          kclManager: {
            code: 'old code',
            dispatch,
            setSketchSolveDiagnostics,
            updateCodeEditor,
            syncSketchSolveOutcome,
          },
          selectedIds: [],
          duringAreaSelectIds: [],
        },
        event: {
          type: 'update sketch outcome',
          data: {
            sourceDelta: { text: 'new code' },
            sceneGraphDelta,
            suppressExecOutcomeIssues: true,
            refreshLintDiagnostics: false,
          },
        },
      } as any)

      expect(toastErrorSpy).not.toHaveBeenCalled()
      expect(
        result.sketchExecOutcome?.sceneGraphDelta.exec_outcome.issues
      ).toEqual(sceneGraphDelta.exec_outcome.issues)
      expect(setSketchSolveDiagnostics).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            message: 'Overlapping geometry',
            severity: 'warning',
          }),
        ])
      )
      expect(syncSketchSolveOutcome).toHaveBeenCalledWith(
        'new code',
        sceneGraphDelta,
        { refreshLintDiagnostics: false }
      )
    } finally {
      toastErrorSpy.mockRestore()
    }
  })
})
