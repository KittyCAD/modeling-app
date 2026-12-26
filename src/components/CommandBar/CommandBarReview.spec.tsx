import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import CommandBarReview from '@src/components/CommandBar/CommandBarReview'

const commands = vi.hoisted(() => ({ useState: vi.fn(), send: vi.fn() }))
vi.mock('@src/lib/boot', () => ({ useApp: () => ({ commands }) }))
vi.mock('@src/hooks/useResolvedTheme', () => ({
  useResolvedTheme: () => 'light',
}))

it('clears an optional zero by keyboard and restores focus when review updates in place', async () => {
  const user = userEvent.setup()
  const args = {
    count: {
      inputType: 'options',
      options: [{ name: 'Zero', value: 0 }],
      required: false,
    },
    name: { inputType: 'string', required: true },
  }
  const snapshot = (argumentsToSubmit: Record<string, unknown>) => ({
    matches: (state: string) => state === 'Review',
    context: {
      selectedCommand: { name: 'Test command', args },
      argumentDrafts: {},
      argumentsToSubmit,
    },
  })
  const stepBack = vi.fn()
  commands.useState.mockReturnValue(snapshot({ name: 'keep', count: 0 }))
  const { rerender } = render(<CommandBarReview stepBack={stepBack} />)
  expect(screen.queryByRole('button', { name: 'Clear Name' })).toBeNull()
  screen.getByRole('button', { name: /Count.*0/ }).focus()
  await user.tab()
  expect(document.activeElement).toBe(
    screen.getByRole('button', { name: /Name.*keep/ })
  )
  await user.tab()
  expect(document.activeElement).toBe(
    screen.getByRole('button', { name: 'Clear Count' })
  )
  await user.keyboard('{Enter}')
  expect(commands.send).toHaveBeenCalledExactlyOnceWith({
    type: 'Remove argument',
    data: { arg: { ...args.count, name: 'count' } },
  })

  commands.useState.mockReturnValue(snapshot({ name: 'keep' }))
  rerender(<CommandBarReview stepBack={stepBack} />)
  expect(screen.queryByRole('button', { name: 'Clear Count' })).toBeNull()
  expect(document.activeElement).toBe(
    screen.getByRole('button', { name: /Submit/ })
  )
})
