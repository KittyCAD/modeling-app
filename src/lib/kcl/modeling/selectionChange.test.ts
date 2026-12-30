import type { SelectionClickIntent } from '@src/lib/selectionClickBindings'
import { EditorSelection } from '@codemirror/state'
import { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import {
  changeSelection,
  type SelectionEditor,
} from '@src/lib/kcl/modeling/selectionChange'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import * as selections from '@src/lib/selections'
import type {
  Selections,
  SetSelections,
} from '@src/machines/modelingSharedTypes'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => vi.restoreAllMocks())

function setup() {
  const engineCommandManager = new ConnectionManager({
    settingsActor: createTestSettings().actor,
  })
  const send = vi
    .spyOn(engineCommandManager, 'sendSceneCommand')
    .mockResolvedValue(null)
  const source = {
    createEditorSelection: vi.fn(() => EditorSelection.single(1)),
    dispatch: vi.fn(),
    revealCodeSelection: vi.fn(),
  }
  const editor: SelectionEditor = {
    code: 'abc',
    artifactGraph: new Map(),
    source,
    isShiftDown: false,
  }
  const cursor = EditorSelection.single(2)
  const plan = vi.spyOn(selections, 'planSelectionBatch').mockReturnValue({
    engineEvents: [
      {
        type: 'modeling_cmd_req',
        cmd_id: 'clear',
        cmd: { type: 'select_clear' },
      },
      {
        type: 'modeling_cmd_req',
        cmd_id: 'add',
        cmd: { type: 'select_add', entities: ['picked'] },
      },
    ],
    codeMirrorSelection: cursor,
  })
  function pick(
    setSelections: SetSelections,
    selectionRanges: Selections = { graphSelections: [], otherSelections: [] },
    click?: SelectionClickIntent
  ) {
    return changeSelection({
      setSelections,
      selectionRanges,
      click,
      selectionEditor: editor,
      engineCommandManager,
    })
  }
  return { pick, editor, source, plan, send, cursor }
}

const primitive = {
  selectionType: 'enginePrimitiveSelection',
  selection: {
    type: 'enginePrimitive',
    entityId: 'same-id',
    primitiveIndex: 1,
    primitiveType: 'face',
  },
} satisfies SetSelections
const region = {
  selectionType: 'engineRegionSelection',
  selection: {
    type: 'engineRegion',
    id: 'same-id',
    sketchId: 'sketch',
    point: { x: 0, y: 1 },
  },
} satisfies SetSelections
const plane = {
  selectionType: 'defaultPlaneSelection',
  selection: { name: 'XY', id: 'xy' },
} satisfies SetSelections
const code = {
  selectionType: 'singleCodeCursor',
  selection: {
    codeRef: { range: [0, 2, 0], pathToNode: [] },
  },
} satisfies SetSelections

it.each([
  [primitive, region],
  [region, primitive],
] as const)(
  'toggles $0.selectionType by kind and ID without moving the code cursor',
  (pick, other) => {
    const view = setup()
    const current = {
      graphSelections: [code.selection],
      otherSelections: [other.selection],
    }
    view.editor.isShiftDown = true
    const added = view.pick(pick, current)
    expect(added).toEqual({
      ...current,
      otherSelections: [other.selection, pick.selection],
    })
    expect(view.pick(pick, added)).toEqual(current)
    view.editor.isShiftDown = false
    expect(view.pick(pick, added)).toEqual({
      graphSelections: [],
      otherSelections: [pick.selection],
    })
    expect(view.source.dispatch).not.toHaveBeenCalled()
  }
)

const complete = {
  selectionType: 'completeSelection',
  selection: { graphSelections: [code.selection], otherSelections: [] },
} satisfies SetSelections
it.each([primitive, region, plane, code, complete])(
  'sends one ordered highlight batch for $selectionType',
  (request) => {
    const { pick, plan, send, source, cursor } = setup()
    const next = pick(request)
    expect(plan).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ selections: next })
    )
    expect(send.mock.calls.map(([event]) => event)).toEqual([
      expect.objectContaining({ cmd_id: 'clear' }),
      expect.objectContaining({ cmd_id: 'add' }),
    ])
    if (request === complete) {
      expect(source.createEditorSelection).toHaveBeenCalledWith(next)
      expect(source.dispatch).toHaveBeenCalledWith(
        expect.objectContaining({ selection: EditorSelection.single(1) })
      )
    } else if (request === plane || request === code) {
      expect(source.dispatch).toHaveBeenCalledWith(
        expect.objectContaining({ selection: cursor })
      )
    }
  }
)

it('keeps an axis pick and a mirrored editor selection local', () => {
  const { pick, plan, source, editor } = setup()
  const readShift = vi.fn(() => false)
  Object.defineProperty(editor, 'isShiftDown', { get: readShift })
  const current = pick({
    selectionType: 'mirrorCodeMirrorSelections',
    selection: complete.selection,
  })
  expect(current).toEqual(complete.selection)
  expect(readShift).not.toHaveBeenCalled()
  expect(
    pick({ selectionType: 'axisSelection', selection: 'x-axis' }, current)
  ).toEqual({ graphSelections: [], otherSelections: ['x-axis'] })
  expect(plan).not.toHaveBeenCalled()
  expect(source.dispatch).not.toHaveBeenCalled()
})

it('lets a click binding replace a selection even when Shift is held', () => {
  const { pick, editor } = setup()
  editor.isShiftDown = true
  expect(
    pick(primitive, complete.selection, { additive: false, clearOnMiss: true })
  ).toEqual({
    graphSelections: [],
    otherSelections: [primitive.selection],
  })
})

it('toggles a plane independently of other selections and clears on a plain miss', () => {
  const { pick } = setup()
  const click = { additive: true, clearOnMiss: true }
  const current = {
    graphSelections: [code.selection],
    otherSelections: [primitive.selection],
  }
  const added = pick(plane, current, click)
  expect(added.otherSelections).toEqual([primitive.selection, plane.selection])
  expect(pick(plane, added, click)).toEqual(current)
  const miss = {
    selectionType: 'singleCodeCursor',
    selection: {},
  } satisfies SetSelections
  expect(pick(miss, current, click)).toEqual({
    graphSelections: [],
    otherSelections: [],
  })
  expect(pick(miss, current, { ...click, clearOnMiss: false })).toEqual(current)
})
