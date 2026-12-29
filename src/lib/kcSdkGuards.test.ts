import { isModelingResponse } from '@src/lib/kcSdkGuards'
import { expect, test } from 'vitest'

test('a null scene command reply is not a modeling response', () => {
  expect(isModelingResponse(null)).toBe(false)
})
