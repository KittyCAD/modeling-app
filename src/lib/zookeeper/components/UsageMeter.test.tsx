import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { UsageMeter } from '@src/lib/zookeeper/components/UsageMeter'

it('shows the remaining share and a separate trace only while running', () => {
  const props = {
    allowance: 60,
    balance: 15,
    overrun: 0,
    active: false,
    error: false,
  }
  const view = render(<UsageMeter {...props} />)
  expect(screen.getByText('15 min')).toBeVisible()
  expect(view.container.querySelector('[stroke-dasharray]')).toHaveAttribute(
    'stroke-dasharray',
    '25 100'
  )
  view.rerender(<UsageMeter {...props} active balance={0.5} />)
  expect(screen.getByText('< 1 min')).toBeVisible()
  expect(view.container.querySelectorAll('circle')).toHaveLength(3)
  view.rerender(<UsageMeter {...props} balance={0} overrun={3.25} />)
  expect(screen.getByText('0 min')).toBeVisible()
  expect(screen.getByText('$3.25')).toBeVisible()
  expect(view.container.querySelectorAll('circle')).toHaveLength(1)
  view.rerender(<UsageMeter {...props} balance={Infinity} />)
  expect(screen.getByText('Unlimited')).toBeInTheDocument()
  view.rerender(<UsageMeter {...props} balance={undefined} />)
  expect(screen.getByText('Loading')).toBeInTheDocument()
  view.rerender(<UsageMeter {...props} error />)
  expect(screen.getByText('Unavailable')).toBeVisible()
})
