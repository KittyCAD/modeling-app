import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { ViewerError } from '@src/lib/viewer/ViewerError'

it('leads with the modeling explanation and keeps the original command available', () => {
  const reason =
    'Chamfer creation failed. This can happen when the length is too large compared to the surrounding geometry.'
  const message =
    'engine: command Solid3dCutEdgeReferences resulted in errors: ' + reason
  const { rerender } = render(<ViewerError message={message} />)
  expect(screen.getByRole('alert').textContent).toBe(reason)
  const details = screen.getByText('Technical details')
  expect(details.parentElement).not.toHaveAttribute('open')
  fireEvent.click(details)
  expect(screen.getByText(message)).toBeVisible()
  rerender(
    <ViewerError message="engine: command Fillet resulted in errors: Invalid radius." />
  )
  expect(
    screen.getByText('Technical details').parentElement
  ).not.toHaveAttribute('open')
})

it('preserves unfamiliar errors and avoids an empty alert', () => {
  const message = 'Unable to read the STEP file.'
  const { rerender } = render(<ViewerError message={message} />)
  expect(screen.getByRole('alert')).toHaveTextContent(message)
  expect(screen.queryByText('Technical details')).toBeNull()
  rerender(<ViewerError message=" " />)
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Couldn’t display the 3D preview.'
  )
})
