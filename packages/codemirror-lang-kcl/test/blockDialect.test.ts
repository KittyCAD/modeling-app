import { ensureSyntaxTree } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'

import { KclLanguage, kcl } from '../src/index'

const sketchCondition =
  'x = if sketch(on = XY) { valid = true }.valid { 1 } else { 0 }'
const callAndObject = 'f()\n{x = 1}'
const preview = '@settings(kclVersion = "4.0-preview")'

describe('versioned block syntax', () => {
  it.each(['\n// Comment\n', '/* first *//* second */'])(
    'keeps the block attached across comments in KCL 4 (%j)',
    (gap) => {
      const tree = KclLanguage.parser.parse(
        preview + '\nx = f()' + gap + '{ v = 1 }'
      )
      const call = tree.topNode
        .getChild('VariableDeclaration')
        ?.getChild('CallExpression')
      expect(tree.toString()).not.toContain('⚠')
      expect(
        call?.getChild('Body')?.getChild('VariableDeclaration')
      ).toBeTruthy()
    }
  )

  it.each(['', '1.0', '2.0', '"3.0-preview"', '3.0'])(
    'preserves the legacy sketch condition and standalone object for version %j',
    (version) => {
      const header = version ? `@settings(kclVersion = ${version})\n` : ''
      const tree = KclLanguage.parser.parse(
        header + sketchCondition + '\n' + callAndObject
      )
      expect(tree.toString()).not.toContain('⚠')
      const condition = tree.topNode
        .getChild('VariableDeclaration')
        ?.getChild('IfExpression')
      expect(
        condition
          ?.getChild('MemberExpression')
          ?.getChild('SketchBlockExpression')
      ).toBeTruthy()
      const statements = tree.topNode.getChildren('ExpressionStatement')
      expect(statements.map((statement) => statement.firstChild?.name)).toEqual(
        ['CallExpression', 'ObjectExpression']
      )
    }
  )

  it.each([
    `// ${preview}`,
    `/* ${preview} */`,
    `message = '${preview}'`,
    `fn helper() { ${preview} }`,
    '@other(kclVersion = "4.0-preview")',
    '@settings(other = { kclVersion = "4.0-preview" })',
    preview + '\n@settings(kclVersion = 3.0)',
  ])('ignores an ineffective version declaration in %s', (prefix) => {
    const tree = KclLanguage.parser.parse(prefix + '\n' + callAndObject)
    expect(tree.topNode.lastChild?.firstChild?.name).toBe('ObjectExpression')
  })

  it.each(["'4-preview'", "'4.0-preview'", "(('4.0.0-preview'))"])(
    'reads version %s in a multiline settings annotation after a block call',
    (version) => {
      const tree = KclLanguage.parser.parse(
        callAndObject +
          `\n@settings(\n defaultLengthUnit = mm,\n kclVersion = ${version},\n)`
      )
      expect(
        tree.topNode.firstChild?.getChild('CallExpression')?.getChild('Body')
      ).toBeTruthy()
    }
  )

  it('reparses unchanged statements when a version declaration is added or removed', () => {
    // Long enough for Lezer to reuse fragments across the edit at the end.
    const doc = callAndObject + '\n' + 'padding = 0\n'.repeat(400)
    let state = EditorState.create({ doc, extensions: [kcl()] })
    function callHasBlock() {
      const tree = ensureSyntaxTree(state, state.doc.length, 1000)
      const call = tree?.topNode.firstChild?.getChild('CallExpression')
      expect(call).toBeTruthy()
      return Boolean(call?.getChild('Body'))
    }
    expect(callHasBlock()).toBe(false)
    state = state.update({
      changes: { from: doc.length, insert: preview },
    }).state
    expect(callHasBlock()).toBe(true)
    state = state.update({
      changes: { from: doc.length, to: state.doc.length },
    }).state
    expect(callHasBlock()).toBe(false)
  })
})
