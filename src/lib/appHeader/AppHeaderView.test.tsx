import { AppHeaderView } from '@src/lib/appHeader/AppHeaderView'
import {
  appHeaderStartItemsFacet,
  appHeaderEndItemsFacet,
} from '@src/lib/appHeader/registry/contract'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { Registry, contribute, slot } from 'plankton'
import { afterEach, expect, it, vi } from 'vitest'

let registry: Registry
vi.mock('@src/lib/boot', () => ({ useApp: () => ({ registry }) }))
afterEach(async () => {
  cleanup()
  await registry.dispose()
})

it('updates both header zones when extensions are installed and removed', async () => {
  registry = new Registry()
  const contributions = slot([])
  await registry.configure([contributions])
  render(
    <AppHeaderView
      startItems={[{ id: 'title', content: <span>Project title</span> }]}
    />
  )
  const start = within(screen.getByTestId('app-header-start'))
  const end = within(screen.getByTestId('app-header-end'))
  const StartItem = () => <span>Projects</span>
  const EndItem = () => <button>Account</button>
  await act(async () => {
    await registry.replace(contributions, [
      contribute(appHeaderStartItemsFacet, () => ({
        id: 'navigation',
        order: -100,
        Component: StartItem,
      })),
      contribute(appHeaderEndItemsFacet, () => ({
        id: 'account',
        Component: EndItem,
      })),
    ])
  })
  expect(
    start.getAllByText(/Projects|Project title/).map((item) => item.textContent)
  ).toEqual(['Projects', 'Project title'])
  expect(end.getByRole('button', { name: 'Account' })).toBeInTheDocument()
  expect(
    start.queryByRole('button', { name: 'Account' })
  ).not.toBeInTheDocument()
  await act(async () => {
    await registry.replace(contributions, [])
  })
  expect(start.queryByText('Projects')).not.toBeInTheDocument()
  expect(start.getByText('Project title')).toBeVisible()
  expect(end.queryByRole('button', { name: 'Account' })).not.toBeInTheDocument()
})
