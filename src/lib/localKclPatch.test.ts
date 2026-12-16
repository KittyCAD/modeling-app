import { appendLocalKclStatement } from '@src/lib/localKclPatch'
import { expect, test } from 'vitest'

test('preserves existing KCL and appends the model statement', () => {
  const currentCode = 'region001 = region(segments = [sketch001.circle1])\n'
  expect(
    appendLocalKclStatement(
      currentCode,
      'extrude001 = extrude(region001, length = 20mm)'
    )
  ).toBe(`${currentCode}extrude001 = extrude(region001, length = 20mm)\n`)
})

test('rejects an empty model edit', () => {
  expect(appendLocalKclStatement('x = 1', ' ')).toBeInstanceOf(Error)
})
