import { signal } from '@preact/signals-core'
import { describe, expect, it, vi } from 'vitest'

import { evaluateCommandArgumentFlags } from '@src/components/CommandBar/utils'
import type { CommandArgument } from '@src/lib/commandTypes'

describe('evaluateCommandArgumentFlags', () => {
  it('passes both command and machine context to argument flags', () => {
    const target = signal({ editing: true })
    const context = { argumentsToSubmit: { mode: 'Edit' } }
    const hidden = vi.fn(() => true)
    const required = vi.fn(() => false)
    const arg = {
      inputType: 'string',
      target,
      hidden,
      required,
    } satisfies CommandArgument<unknown>

    expect(evaluateCommandArgumentFlags(arg, context)).toEqual({
      isHidden: true,
      isRequired: false,
    })
    expect(hidden).toHaveBeenCalledWith(context, target.peek())
    expect(required).toHaveBeenCalledWith(context, target.peek())
  })
})
