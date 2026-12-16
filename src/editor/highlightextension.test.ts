import { EditorState } from '@codemirror/state'
import {
  addLineHighlight,
  addLineHighlightEvent,
  lineHighlightField,
} from '@src/editor/highlightextension'
import { expect, it } from 'vitest'

it('keeps the outer highlight at offset zero until cleared', () => {
  const doc = 'outer(inner)'
  let state = EditorState.create({ doc, extensions: [lineHighlightField] })
  const highlight = (...ranges: [number, number][]) => {
    state = state.update({
      annotations: addLineHighlightEvent,
      effects: addLineHighlight.of(ranges),
    }).state
    return state.field(lineHighlightField)
  }

  const marks = highlight([6, 11], [0, doc.length])
  expect(marks.size).toBe(2)
  expect(marks.iter()).toMatchObject({ from: 0, to: doc.length })
  expect(highlight([0, 0]).size).toBe(0)
})
