import { TestNavigation } from '@src/test-setup/navigation'
import { render, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { createRouterRegistryService } from '@src/registry/extensions/router'
import { RouterServiceSync } from '@src/test-setup/RouterServiceSync'

describe('RouterServiceSync', () => {
  it('seeds the router service from the test navigation host', async () => {
    const router = createRouterRegistryService()

    render(
      <TestNavigation initialEntries={['/initial?tab=unit#anchor']}>
        <RouterServiceSync router={router} />
      </TestNavigation>
    )

    await waitFor(() => {
      expect(router.isReady.value).toBe(true)
      expect(router.location.value.pathname).toBe('/initial')
    })

    expect(router.location.value.search).toBe('?tab=unit')
    expect(router.location.value.hash).toBe('#anchor')

    void router.navigate('/next')

    await waitFor(() => {
      expect(router.location.value.pathname).toBe('/next')
    })
  })
})
