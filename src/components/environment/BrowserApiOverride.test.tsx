import { BrowserApiOverride } from '@src/components/environment/BrowserApiOverride'
import { readBrowserApiSubdomain } from '@src/env'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.localStorage.removeItem('zds-api-subdomain-override')
})

it('applies and clears the review lab from the sign-in control', () => {
  const reload = vi.fn()
  vi.stubGlobal('window', {
    ...window,
    location: {
      hostname: 'test.vercel.dev.zoo.dev',
      protocol: 'https:',
      reload,
    },
    localStorage: window.localStorage,
  })

  const { rerender } = render(<BrowserApiOverride />)
  const field = screen.getByRole('textbox', { name: 'API override' })
  const apply = screen.getByRole('button', { name: 'Apply' })
  fireEvent.change(field, { target: { value: 'https://external.example' } })
  fireEvent.click(apply)
  expect(screen.getByRole('alert')).toHaveTextContent('Invalid API subdomain')
  expect(reload).not.toHaveBeenCalled()

  fireEvent.change(field, { target: { value: 'api-review' } })
  fireEvent.click(apply)
  expect(readBrowserApiSubdomain()).toBe('api-review')
  expect(reload).toHaveBeenCalledOnce()

  rerender(<BrowserApiOverride />)
  fireEvent.click(screen.getByRole('button', { name: 'Clear API override' }))
  expect(readBrowserApiSubdomain()).toBe('')
  expect(reload).toHaveBeenCalledTimes(2)
})
