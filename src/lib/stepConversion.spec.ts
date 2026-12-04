import { initialiseWasmNode } from '@src/lang/wasmUtilsNode'
import { validateNativeConversion } from '@src/lib/stepConversion'
import { beforeAll, expect, test } from 'vitest'

beforeAll(async () => {
  await initialiseWasmNode()
})

test('validates native import dependencies using the real KCL parser', () => {
  for (const code of [
    'import "source.step" as part',
    'import "missing.kcl" as part',
    'import "../external.kcl" as part',
    'width = (',
  ]) {
    expect(() => validateNativeConversion({ 'main.kcl': code })).toThrow()
  }
  expect(() =>
    validateNativeConversion({
      'main.kcl': 'import "parts/main.kcl" as bore',
      'parts/main.kcl': 'export diameter = 4mm',
    })
  ).not.toThrow()
})
