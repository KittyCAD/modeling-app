import { getRemoveConstraintsTransform } from '@src/lang/std/sketchcombos'
import { assertParse } from '@src/lang/wasm'
import { loadWasm } from '@src/unitTestUtils'
import { assert, expect, it } from 'vitest'

it.each([
  ['[]', false],
  ['[height * 0.5, ]', false],
  ['{ to = [height, ] }', false],
  ['[height, width, 0]', false],
  ['[height, width]', true],
  ['[1, 2]', false],
] as const)(
  'checks whether line(end = %s) can remove constraints',
  async (end, enabled) => {
    const ast = assertParse(`line(end = ${end})`, await loadWasm())
    const statement = ast.body[0]
    assert(statement.type === 'ExpressionStatement')
    assert(statement.expression.type === 'CallExpressionKw')
    expect(Boolean(getRemoveConstraintsTransform(statement.expression))).toBe(
      enabled
    )
  }
)
