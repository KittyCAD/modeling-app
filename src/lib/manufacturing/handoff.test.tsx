import { signal } from '@preact/signals-core'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { contribute, provide, Registry } from 'plankton'
import type { NavigateOptions, To } from 'react-router-dom'
import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Manufacturing } from '@src/lib/designAreas/DesignAreas'
import {
  factoryJobsFacet,
  factoryJobsNoticeFacet,
} from '@src/lib/home/registry/contract'
import { homeWorkspaceFor } from '@src/lib/home/registry/workspace'
import { createFactoryAccount } from '@src/lib/manufacturing/account'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import { leaves } from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'
import workspaces from '@src/lib/workspaces/registry'
import {
  type AreaContribution,
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { routerService } from '@src/registry/contracts/router'
import { createRouterRegistryService } from '@src/registry/extensions/router'

let registry: Registry
vi.mock('@src/lib/boot', () => ({ useApp: () => ({ registry }) }))
vi.mock('@src/lib/wasm_lib_wrapper', () => ({}))

const job = {
  id: 'b632882f-503b-4604-9f75-84441c3f3538',
  title: 'Bracket',
  status: 'Quoted',
}

beforeEach(() => {
  registry = new Registry()
})
afterEach(async () => {
  cleanup()
  await registry.dispose()
  localStorage.removeItem('zds.workspace.manufacture')
})

it('allows retry and loads the next page even when every earlier job is archived', async () => {
  const account = createFactoryAccount('test', false, 'Personal')
  const refresh = vi.spyOn(account, 'refresh').mockResolvedValue(undefined)
  account.failed.value = true
  await registry.configure([
    provide(factoryService, signal({ account, generation: 1 })),
    contribute(factoryJobsFacet, () => account.jobs.value),
    contribute(factoryJobsNoticeFacet, () =>
      account.failed.value ? 'Could not load Factory jobs.' : undefined
    ),
  ])
  render(<Manufacturing />)
  fireEvent.click(screen.getByRole('button', { name: 'Retry loading jobs' }))
  expect(refresh).toHaveBeenCalledWith()
  act(() => {
    account.failed.value = false
    account.history.value = [{ ...job, id: 'old', status: 'Archived' }]
    account.nextPage.value = 'older'
  })
  expect(screen.queryByText('Want to manufacture a part?')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Load more jobs' }))
  expect(refresh).toHaveBeenLastCalledWith('older')
  act(() => {
    account.history.value = [...account.history.peek(), job]
    account.nextPage.value = undefined
  })
  expect(screen.getByText('Bracket')).toBeVisible()
  expect(screen.queryByText('Archived')).toBeNull()
  expect(screen.queryByText('Load more jobs')).toBeNull()
  account.dispose()
})

it.each(['manufacturing', 'factory.jobs'])(
  'reveals %s in a new tab when its saved pane is hidden',
  async (target) => {
    const router = createRouterRegistryService()
    const viewer = area('viewer', 'global', 'factory.viewer')
    const workspace = 'manufacture'
    const root =
      target === 'factory.jobs'
        ? viewer
        : {
            kind: 'split',
            id: 'panes',
            direction: 'horizontal',
            sizes: [70, 30],
            children: [viewer, area('jobs', 'global', target, true)],
          }
    localStorage.setItem(
      'zds.workspace.manufacture',
      JSON.stringify({
        version: 3,
        workspace,
        defaultVersion: 5,
        root,
      })
    )
    router.setLocation({
      ...router.getLocation(),
      pathname: '/home',
      search: '',
    })
    router.setNavigate((to: To | number, options?: NavigateOptions) => {
      if (typeof to !== 'string') throw new Error('Expected a URL')
      const { pathname, search } = new URL(to, 'https://test.invalid')
      router.setLocation({
        ...router.getLocation(),
        pathname,
        search,
        state: options?.state,
        key: 'destination',
      })
    })
    await registry.configure([
      provide(routerService, router),
      workspaces,
      contribute(factoryJobsFacet, () => [job]),
      contribute(
        workspaceDefinitionsFacet,
        (): WorkspaceCandidate => ({
          workspace: {
            id: workspace,
            label: 'Manufacture',
            defaultScope: 'global',
            defaultVersion: 5,
            layout: viewer,
          },
        })
      ),
      ...['factory.viewer', 'manufacturing', 'factory.jobs'].map((id) =>
        contribute(
          workspaceAreasFacet,
          (): AreaContribution => ({
            id,
            scope: 'global',
            label: id,
            icon: 'factory',
            Component: () => null,
          })
        )
      ),
    ])
    const controller = homeWorkspaceFor(registry)
    const disconnect = controller.connect()
    const tabs = registry.required(workspaceTabsService)
    const home = tabs.activeId.peek()
    render(<Manufacturing />)
    if (target === 'manufacturing') {
      fireEvent.click(screen.getByRole('button', { name: /Bracket/ }))
      fireEvent.click(screen.getByText('View Job Details'))
    } else {
      fireEvent.click(screen.getByText('Submit a New Job'))
    }
    const selection = tabs.selection.peek()
    expect(selection?.workspace.id).toBe(workspace)
    expect(selection?.tabId).not.toBe(home)
    expect(tabs.items.peek().some((tab) => tab.id === home)).toBe(true)
    expect(
      selection &&
        leaves(selection.arrangement.get())
          .filter((item) => !item.collapsed)
          .map((item) => item.areaId)
    ).toEqual(['factory.viewer', target])
    if (target === 'manufacturing')
      expect(selection && leaves(selection.arrangement.get())[1].id).toBe(
        'jobs'
      )
    disconnect()
  }
)
