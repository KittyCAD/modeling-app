import { describe, expect, it } from 'vitest'

import { shouldLockViewControls } from '@src/components/viewControlMenuUtils'

describe('view control menu sketch session helpers', () => {
  it('locks standard view actions in sketchSolveMode when sketch orbit is disabled', () => {
    expect(shouldLockViewControls(true, false)).toBe(true)
  })

  it('does not lock standard view actions in sketch mode when sketch orbit is enabled', () => {
    expect(shouldLockViewControls(true, true)).toBe(false)
  })

  it('does not treat other modeling states as sketch sessions', () => {
    expect(shouldLockViewControls(false, false)).toBe(false)
  })
})
