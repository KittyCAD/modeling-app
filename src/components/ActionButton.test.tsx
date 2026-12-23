import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { ActionButton } from '@src/components/ActionButton'

describe('ActionButton tests', () => {
  it('ActionButton with no iconStart or iconEnd should have even left and right padding', () => {
    render(<ActionButton Element="button">No icons</ActionButton>)
    expect(screen.getByRole('button')).toHaveClass('px-2')
  })

  it('ActionButton with iconStart should have no padding on the left', () => {
    render(
      <ActionButton Element="button" iconStart={{ icon: 'trash' }}>
        Start icon only
      </ActionButton>
    )
    expect(screen.getByRole('button')).toHaveClass('pr-2')
  })

  it('ActionButton with iconEnd should have no padding on the right', () => {
    render(
      <ActionButton Element="button" iconEnd={{ icon: 'trash' }}>
        End icon only
      </ActionButton>
    )
    expect(screen.getByRole('button')).toHaveClass('pl-2')
  })

  it('ActionButton with both icons should have no padding on either side', () => {
    render(
      <ActionButton
        Element="button"
        iconStart={{ icon: 'trash' }}
        iconEnd={{ icon: 'trash' }}
      >
        Both icons
      </ActionButton>
    )
    expect(screen.getByRole('button')).not.toHaveClass('px-2')
    expect(screen.getByRole('button')).toHaveClass('px-0')
  })

  it('external links render without a router provider', () => {
    render(
      <ActionButton Element="externalLink" to="https://zoo.dev/makeathon">
        Register now
      </ActionButton>
    )

    expect(screen.getByRole('link', { name: 'Register now' })).toHaveAttribute(
      'href',
      'https://zoo.dev/makeathon'
    )
  })
})

it('keeps opt-in actions keyboard accessible and does not forward styling props', () => {
  render(
    <ActionButton
      Element="button"
      variant="primary"
      size="sm"
      iconOnly
      aria-label="Create"
      iconStart={{ icon: 'plus' }}
    />
  )
  const button = screen.getByRole('button', { name: 'Create' })
  expect(button.tabIndex).toBe(0)
  expect(button).not.toHaveAttribute('variant')
  expect(button).not.toHaveAttribute('size')
  expect(button).not.toHaveAttribute('icononly')
})
