import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { WorkspaceIntro } from '@src/lib/workspaces/WorkspaceIntro'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('shows New for 60 days from launch, even when the Area stays open', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-20T17:09:59Z'))
  render(
    <WorkspaceIntro heading="Manufacturing" newSince="2026-12-20T17:10:00Z">
      <button type="button">Submit a New Job</button>
    </WorkspaceIntro>
  )
  const button = screen.getByRole('button')
  button.focus()
  expect(screen.queryByText('New')).toBeNull()
  act(() => {
    vi.advanceTimersByTime(1000)
  })
  expect(screen.getByText('New')).toBeVisible()
  act(() => {
    vi.advanceTimersByTime(Date.parse('2027-02-18T17:09:59Z') - Date.now())
  })
  expect(screen.getByText('New')).toBeVisible()
  act(() => {
    vi.advanceTimersByTime(1000)
  })
  expect(screen.queryByText('New')).toBeNull()
  expect(button).toHaveFocus()
})
