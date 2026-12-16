import { foldable } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { expect, it } from 'vitest'

import { kcl } from '../src/index'

it.each(['', '*/'])('folds the block comment body with suffix %j', (suffix) => {
  const comment = '/* note\nlast line 😀Q'
  const doc = comment + suffix
  const state = EditorState.create({ doc, extensions: [kcl()] })
  const line = state.doc.line(1)
  const range = foldable(state, line.from, line.to)
  expect(range).toEqual({ from: 2, to: comment.length })
})
