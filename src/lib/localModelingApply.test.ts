import { describe, expect, test, vi } from 'vitest'

const commandSnapshot = vi.hoisted(() => vi.fn())
const sendCommand = vi.hoisted(() => vi.fn())

vi.mock('@src/lib/boot', () => ({
  app: {
    commands: {
      actor: { getSnapshot: commandSnapshot },
      send: sendCommand,
    },
  },
}))

import { applyLocalModelingSuggestion } from '@src/lib/localModelingApply'

describe('local modeling application', () => {
  test('does not touch the command system after the model or selection changes', async () => {
    const result = await applyLocalModelingSuggestion(
      { command: 'Fillet', argument: 'radius', expression: '2mm' },
      {
        graphSelections: [{ engineEntityId: 'old-edge' }],
        otherSelections: [],
      },
      undefined,
      () => 'selection'
    )

    expect(result).toEqual({
      status: 'unavailable',
      reason:
        'The selection changed while this request was running. Send it again.',
    })
    expect(commandSnapshot).not.toHaveBeenCalled()
    expect(sendCommand).not.toHaveBeenCalled()
  })

  test('does not touch the command system after the active file changes', async () => {
    const result = await applyLocalModelingSuggestion(
      { command: 'Fillet', argument: 'radius', expression: '2mm' },
      {
        graphSelections: [{ engineEntityId: 'old-edge' }],
        otherSelections: [],
      },
      undefined,
      () => 'file'
    )

    expect(result).toEqual({
      status: 'unavailable',
      reason:
        'The active file changed while this request was running. Send it again.',
    })
    expect(commandSnapshot).not.toHaveBeenCalled()
    expect(sendCommand).not.toHaveBeenCalled()
  })
})
