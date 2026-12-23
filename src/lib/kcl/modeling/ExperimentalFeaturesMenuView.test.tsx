import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { ExperimentalFeaturesMenuView } from '@src/lib/kcl/modeling/ExperimentalFeaturesMenuView'

it('hides denied files, and lets enabled files choose a level from the shared menu', async () => {
  const change = vi.fn(async () => undefined)
  const view = render(
    <ExperimentalFeaturesMenuView
      currentLevel={{ type: 'Deny' }}
      onLevelChange={change}
    />
  )
  expect(screen.queryByRole('button')).toBeNull()
  view.rerender(
    <ExperimentalFeaturesMenuView
      currentLevel={{ type: 'Warn' }}
      onLevelChange={change}
    />
  )
  fireEvent.click(
    screen.getByRole('button', { name: 'Experimental features: Warn' })
  )
  expect(
    screen.getByRole('button', { name: 'Warn current' })
  ).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Allow' })).toBeInTheDocument()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Deny' }))
  })
  expect(change).toHaveBeenCalledWith({ type: 'Deny' })
  expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull()
})
