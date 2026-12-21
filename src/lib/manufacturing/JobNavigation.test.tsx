import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { signal } from '@preact/signals-core'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { routerService } from '@src/registry/contracts/router'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import Manufacturing from '@src/lib/manufacturing/ManufacturingJobs'
import type { RecentJob } from '@src/lib/manufacturing/account'
const tabStore = {
  selection: signal(undefined),
  items: signal([]),
  requestArea: (href: string, areaId: string) => ({
    href,
    areaId,
    requestId: 'request',
  }),
}

const navigate = vi.fn()
const liveJobs: RecentJob[] = []
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    registry: {
      optional: (service: unknown) => {
        if (service === workspaceTabsService) return tabStore
        if (service === routerService)
          return { location: signal({ search: '' }) }
      },
      required: (service: unknown) => {
        if (service === workspaceTabsService) return tabStore
        if (service === factoryService)
          return signal({
            generation: 1,
            account: {
              history: signal(liveJobs),
              loading: signal(false),
              failed: signal(false),
              nextPage: signal(undefined),
              draft: signal({}),
              canReplace: () => true,
              discard: vi.fn(),
            },
          })

        if (service === routerService) return { navigate }
        throw new Error('Unexpected service')
      },
    },
  }),
}))
afterEach(() => {
  cleanup()
  liveJobs.length = 0
  navigate.mockReset()
})
it('opens a new global Manufacturing workspace tab from either job state', () => {
  render(<Manufacturing />)
  const openWorkspace = () => {
    fireEvent.click(
      screen.getByRole('button', { name: 'Manufacturing Workspace' })
    )
    expect(navigate).toHaveBeenLastCalledWith('/home?workspace=manufacture', {
      state: { workspaceTabId: expect.stringMatching(/^home:/) },
    })
    return navigate.mock.lastCall?.[1].state.workspaceTabId
  }
  const firstTab = openWorkspace()
  expect(screen.queryByText('Show sample jobs')).toBeNull()
  expect(openWorkspace()).not.toBe(firstTab)
})

it('opens real jobs and new quotes from the dashboard, keeping previews separate', () => {
  const id = '26ff3cf1-6ba5-4794-a7b6-6b0780f076de'
  liveJobs.push({
    id,
    title: 'Clamp plate',
    status: 'Quoting',
    tone: 'pending',
  })
  render(<Manufacturing />)
  expect(screen.queryByText('Fan housing')).toBeNull()
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'Clamp' },
  })
  fireEvent.click(screen.getByRole('button', { name: /Clamp plate/ }))
  fireEvent.click(screen.getByText('View Job Details'))
  expect(navigate).toHaveBeenLastCalledWith(
    '/home?workspace=manufacture&job=' + id,
    {
      state: {
        workspaceTabId: expect.stringMatching(/^home:/),
        revealArea: {
          href: '/home?workspace=manufacture&job=' + id,
          areaId: 'manufacturing',
          requestId: 'request',
        },
      },
    }
  )
  fireEvent.click(screen.getByRole('button', { name: 'Submit a New Job' }))
  expect(navigate).toHaveBeenLastCalledWith(
    '/home?workspace=manufacture&action=new-job',
    {
      state: {
        workspaceTabId: expect.stringMatching(/^home:/),
        revealArea: {
          href: '/home?workspace=manufacture&action=new-job',
          areaId: 'factory.part',
          requestId: 'request',
        },
      },
    }
  )
})
