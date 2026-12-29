import type { ParseResult, SourceRange } from '@src/lang/wasm'
import {
  applyVectorToPoint2D,
  getNumericValue,
  hasNumericValue,
  getCalculatedKclExpressionValue,
  getStringValue,
  stringToKclExpression,
} from '@src/lib/kclHelpers'
import { exprToNumber } from '@src/machines/sketchSolve/constraints/constraintUtils'
import { buildTheWorldAndNoEngineConnection } from '@src/unitTestUtils'
import { describe, expect, it } from 'vitest'
import { Vector2 } from 'three'
import type { Expr } from '@rust/kcl-lib/bindings/FrontendApi'

it('reads and moves placed coordinates just like other numeric inputs', () => {
  const x: Expr = { type: 'PlacedVar', value: 1.125, units: 'Mm', decimals: 3 }
  const y: Expr = { type: 'Var', value: 2, units: 'Mm' }
  expect(hasNumericValue(x)).toBe(true)
  expect(getNumericValue(x)).toBe(1.125)
  expect(exprToNumber(x)).toBe(1.125)
  expect(applyVectorToPoint2D({ x, y }, new Vector2(1, -1))).toEqual({
    x: { type: 'Var', value: 2.125, units: 'Mm' },
    y: { type: 'Var', value: 1, units: 'Mm' },
  })
})

describe('KCL expression calculations', () => {
  it('calculates a simple expression without units', async () => {
    const { rustContext } = await buildTheWorldAndNoEngineConnection()
    const actual = await getCalculatedKclExpressionValue('1 + 2', rustContext)
    const coercedActual = actual as Exclude<typeof actual, Error | ParseResult>
    expect(coercedActual).not.toHaveProperty('errors')
    expect(coercedActual.valueAsString).toEqual('3')
    expect(coercedActual?.astNode).toBeDefined()
  })
  it('calculates a simple expression with units', async () => {
    const { rustContext } = await buildTheWorldAndNoEngineConnection()
    const actual = await getCalculatedKclExpressionValue(
      '1deg + 30deg',
      rustContext
    )
    const coercedActual = actual as Exclude<typeof actual, Error | ParseResult>
    expect(coercedActual).not.toHaveProperty('errors')
    expect(coercedActual.valueAsString).toEqual('31deg')
    expect(coercedActual?.astNode).toBeDefined()
  })

  it('preserves source units on KCL command expressions', async () => {
    const { rustContext } = await buildTheWorldAndNoEngineConnection()
    const actual = await stringToKclExpression('0.1in', rustContext)
    const coercedActual = actual as Exclude<typeof actual, Error | ParseResult>
    expect(coercedActual).not.toHaveProperty('errors')
    expect(coercedActual.valueText).toBe('0.1in')
    expect(coercedActual.valueAst).toMatchObject({
      raw: '0.1in',
      type: 'Literal',
    })
  })

  it('returns NAN for an invalid expression', async () => {
    const { rustContext } = await buildTheWorldAndNoEngineConnection()
    const actual = await getCalculatedKclExpressionValue('1 + x', rustContext)
    const coercedActual = actual as Exclude<typeof actual, Error | ParseResult>
    expect(coercedActual.valueAsString).toEqual('NAN')
    expect(coercedActual.astNode).toBeDefined()
  })

  it('returns NAN for arrays when allowArrays is false (default)', async () => {
    const { rustContext } = await buildTheWorldAndNoEngineConnection()
    const actual = await getCalculatedKclExpressionValue(
      '[1, 2, 3]',
      rustContext,
      { allowArrays: false }
    )
    const coercedActual = actual as Exclude<typeof actual, Error | ParseResult>
    expect(coercedActual.valueAsString).toEqual('NAN')
    expect(coercedActual.astNode).toBeDefined()
  })

  it('returns NAN for arrays when allowArrays is explicitly false', async () => {
    const { rustContext } = await buildTheWorldAndNoEngineConnection()
    const actual = await getCalculatedKclExpressionValue(
      '[1, 2, 3]',
      rustContext,
      { allowArrays: false }
    )
    const coercedActual = actual as Exclude<typeof actual, Error | ParseResult>
    expect(coercedActual.valueAsString).toEqual('NAN')
    expect(coercedActual.astNode).toBeDefined()
  })

  it('formats simple number arrays when allowArrays is true', async () => {
    const { rustContext } = await buildTheWorldAndNoEngineConnection()
    const actual = await getCalculatedKclExpressionValue(
      '[1, 2, 3]',
      rustContext,
      { allowArrays: true }
    )
    const coercedActual = actual as Exclude<typeof actual, Error | ParseResult>
    expect(coercedActual).not.toHaveProperty('errors')
    expect(coercedActual.valueAsString).toEqual('[1, 2, 3]')
    expect(coercedActual.astNode).toBeDefined()
  })

  it('formats arrays with units when allowArrays is true', async () => {
    const { rustContext } = await buildTheWorldAndNoEngineConnection()
    const actual = await getCalculatedKclExpressionValue(
      '[1mm, 2mm, 3mm]',
      rustContext,
      { allowArrays: true }
    )
    const coercedActual = actual as Exclude<typeof actual, Error | ParseResult>
    expect(coercedActual).not.toHaveProperty('errors')
    expect(coercedActual.valueAsString).toEqual('[1mm, 2mm, 3mm]')
    expect(coercedActual.astNode).toBeDefined()
  })

  it('formats mixed arrays when allowArrays is true', async () => {
    const { rustContext } = await buildTheWorldAndNoEngineConnection()
    const actual = await getCalculatedKclExpressionValue(
      '[0, 1, 0]',
      rustContext,
      { allowArrays: true }
    )
    const coercedActual = actual as Exclude<typeof actual, Error | ParseResult>
    expect(coercedActual).not.toHaveProperty('errors')
    expect(coercedActual.valueAsString).toEqual('[0, 1, 0]')
    expect(coercedActual.astNode).toBeDefined()
  })

  it('rejects arrays with non-numeric types when allowArrays is true', async () => {
    const { rustContext } = await buildTheWorldAndNoEngineConnection()
    // Arrays non-numeric values should be rejected even when allowArrays is true
    const actual = await getCalculatedKclExpressionValue(
      '[1, true, 0]',
      rustContext,
      { allowArrays: true }
    )
    const coercedActual = actual as Exclude<typeof actual, Error | ParseResult>
    expect(coercedActual.valueAsString).toEqual('NAN')
    expect(coercedActual.astNode).toBeDefined()
  })

  it('formats string arrays when allowStringArrays is true', async () => {
    const { rustContext } = await buildTheWorldAndNoEngineConnection()
    const actual = await getCalculatedKclExpressionValue(
      '["A", "B"]',
      rustContext,
      { allowArrays: true, allowStringArrays: true }
    )
    const coercedActual = actual as Exclude<typeof actual, Error | ParseResult>
    expect(coercedActual).not.toHaveProperty('errors')
    expect(coercedActual.valueAsString).toEqual('["A", "B"]')
    expect(coercedActual.astNode).toBeDefined()
  })

  it('rejects string arrays without allowStringArrays', async () => {
    const { rustContext } = await buildTheWorldAndNoEngineConnection()
    const actual = await getCalculatedKclExpressionValue(
      '["A", "B"]',
      rustContext,
      { allowArrays: true }
    )
    const coercedActual = actual as Exclude<typeof actual, Error | ParseResult>
    expect(coercedActual.valueAsString).toEqual('NAN')
    expect(coercedActual.astNode).toBeDefined()
  })

  it('formats arrays with mixed numeric values (integers and floats) when allowArrays is true', async () => {
    const { rustContext } = await buildTheWorldAndNoEngineConnection()
    // Arrays different numeric types should work fine
    const actual = await getCalculatedKclExpressionValue(
      '[1, 2.5, 0]',
      rustContext,
      { allowArrays: true }
    )
    const coercedActual = actual as Exclude<typeof actual, Error | ParseResult>
    expect(coercedActual).not.toHaveProperty('errors')
    expect(coercedActual.valueAsString).toEqual('[1, 2.5, 0]')
    expect(coercedActual.astNode).toBeDefined()
  })

  it('handles arrays with undefined variables when allowArrays is true', async () => {
    const { rustContext } = await buildTheWorldAndNoEngineConnection()
    // Test happens with arrays containing undefined variables like [0, x, 0]
    const actual = await getCalculatedKclExpressionValue(
      '[0, x, 0]',
      rustContext,
      { allowArrays: true }
    )
    const coercedActual = actual as Exclude<typeof actual, Error | ParseResult>
    // This returns 'NAN' because 'x' is undefined - the entire array expression fails
    expect(coercedActual.valueAsString).toEqual('NAN')
    expect(coercedActual.astNode).toBeDefined()
  })

  it('handles arrays with arithmetic expressions when allowArrays is true', async () => {
    const { rustContext } = await buildTheWorldAndNoEngineConnection()
    // Test containing expressions like [0, 2 + 3, 0] that evaluate to numbers
    const actual = await getCalculatedKclExpressionValue(
      '[0, 2 + 3, 0]',
      rustContext,
      { allowArrays: true }
    )
    const coercedActual = actual as Exclude<typeof actual, Error | ParseResult>
    expect(coercedActual).not.toHaveProperty('errors')
    expect(coercedActual.valueAsString).toEqual('[0, 5, 0]')
    expect(coercedActual.astNode).toBeDefined()
  })

  it('rejects empty arrays when allowArrays is true', async () => {
    const { rustContext } = await buildTheWorldAndNoEngineConnection()
    // Empty aren't useful for geometric operations and should be rejected
    const actual = await getCalculatedKclExpressionValue('[]', rustContext)
    const coercedActual = actual as Exclude<typeof actual, Error | ParseResult>
    expect(coercedActual.valueAsString).toEqual('NAN')
    expect(coercedActual.astNode).toBeDefined()
  })

  it('rejects arrays when allowArrays parameter is omitted', async () => {
    const { rustContext } = await buildTheWorldAndNoEngineConnection()
    const actual = await getCalculatedKclExpressionValue(
      '[1, 2, 3]',
      rustContext
    )
    const coercedActual = actual as Exclude<typeof actual, Error | ParseResult>
    expect(coercedActual.valueAsString).toEqual('NAN')
    expect(coercedActual.astNode).toBeDefined()
  })
})

describe('getStringValue', () => {
  it('returns a string value from a range', () => {
    const code = `appearance(abc, color = "#00FF00")`
    const range: SourceRange = [25, 25 + 7, 0] // '#00FF00' range
    const result = getStringValue(code, range)
    expect(result).toBe('#00FF00')
  })

  it('an empty string on bad range', () => {
    const code = 'badboi'
    const range: SourceRange = [10, 12, 0]
    const result = getStringValue(code, range)
    expect(result).toBe('')
  })
})
