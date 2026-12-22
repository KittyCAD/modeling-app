import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { signal } from '@preact/signals-core'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import Manufacturing from '@src/lib/manufacturing/ManufacturingJobs'
import type { RecentJob } from '@src/lib/manufacturing/account'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import { createTabActions } from '@src/lib/workspaces/tabActions'
import { createRouterRegistryService } from '@src/registry/extensions/router'

const navigate = vi.fn()
const router = createRouterRegistryService()
router.setNavigate(navigate)
function testTabs() {
  const store = createWorkspaceTabs()
  return Object.assign(
    store,
    createTabActions(
      store,
      () => router,
      () => undefined,
      () => undefined
    )
  )
}
let tabStore = testTabs()
const liveJobs: RecentJob[] = []
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    registry: {
      optional: (service: unknown) => {
        if (service === workspaceTabsService) return tabStore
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

        throw new Error('Unexpected service')
      },
    },
  }),
}))
afterEach(() => {
  cleanup()
  tabStore.dispose()
  tabStore = testTabs()
  liveJobs.length = 0
  navigate.mockReset()
})
it('opens a fresh tab for the explicit Manufacturing Workspace button', () => {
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
  tabStore.visitHome('/home?workspace=manufacture', firstTab)
  expect(openWorkspace()).not.toBe(firstTab)
})

it('reveals jobs and new quotes in the existing Manufacturing tab', () => {
  const id = '26ff3cf1-6ba5-4794-a7b6-6b0780f076de'
  tabStore.visitHome(
    '/home?workspace=manufacture&job=previous',
    'home:existing'
  )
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
        workspaceTabId: 'home:existing',
        revealArea: {
          href: '/home?workspace=manufacture&job=' + id,
          areaId: 'manufacturing',
          requestId: expect.anything(),
        },
      },
    }
  )
  fireEvent.click(screen.getByRole('button', { name: 'Submit a New Job' }))
  expect(navigate).toHaveBeenLastCalledWith('/home?workspace=manufacture', {
    state: {
      workspaceTabId: 'home:existing',
      revealArea: {
        href: '/home?workspace=manufacture',
        areaId: 'factory.part',
        requestId: expect.anything(),
      },
    },
  })
})
