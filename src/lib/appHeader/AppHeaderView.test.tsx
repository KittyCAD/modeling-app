import { HomeAppHeader } from '@src/routes/HomeAppHeader'
import { LegacyAppHeader } from '@src/lib/appHeader/registry/LegacyAppHeader'
import { lspService, type LspService } from '@src/lang/lsp/registry/contract'
import { APP_NAME } from '@src/lib/constants'
import { MemoryRouter } from 'react-router-dom'
import { AppHeaderView } from '@src/lib/appHeader/AppHeaderView'
import {
  appHeaderStartItemsFacet,
  appHeaderEndItemsFacet,
} from '@src/lib/appHeader/registry/contract'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { Registry, contribute, provide, slot } from 'plankton'
import { afterEach, expect, it, vi } from 'vitest'

let registry: Registry | undefined
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({ registry }),
  useSingletons: () => ({}),
}))
afterEach(async () => {
  cleanup()
  await registry?.dispose()
  registry = undefined
})

it('lays out the supplied header content without registry providers', () => {
  render(
    <AppHeaderView
      start={<span>Project title</span>}
      end={<button>Help</button>}
    />
  )
  expect(
    within(screen.getByTestId('app-header-start')).getByText('Project title')
  ).toBeVisible()
  expect(
    within(screen.getByTestId('app-header-end')).getByRole('button', {
      name: 'Help',
    })
  ).toBeVisible()
})

it('lets project tabs shrink while preserving space for header controls', () => {
  render(<AppHeaderView appearance="project-shell" />)
  expect(screen.getByTestId('app-header-start')).toHaveClass('min-w-0')
  expect(screen.getByTestId('app-header-end')).not.toHaveClass('min-w-0')
})

it('keeps the legacy project header colors and control styling', async () => {
  registry = new Registry()
  await registry.configure([
    contribute(appHeaderEndItemsFacet, () => ({
      id: 'account',
      Component: ({ className }) => (
        <button className={className}>Account</button>
      ),
    })),
  ])
  render(<LegacyAppHeader />)
  expect(screen.queryByText(APP_NAME)).not.toBeInTheDocument()

  expect(screen.getByTestId('app-header')).toHaveClass(
    'bg-chalkboard-10',
    'dark:bg-chalkboard-90',
    'border-chalkboard-30',
    'dark:border-chalkboard-70'
  )
  expect(screen.getByRole('button', { name: 'Account' })).toHaveClass(
    'bg-chalkboard-10/80',
    'dark:bg-chalkboard-100/50',
    'hover:border-chalkboard-40'
  )
})

it('updates both header zones when extensions are installed and removed', async () => {
  registry = new Registry()
  const contributions = slot([])
  await registry.configure([
    contributions,
    provide(lspService, {} as LspService),
  ])
  render(
    <MemoryRouter>
      <HomeAppHeader registry={registry} />
    </MemoryRouter>
  )
  const start = within(screen.getByTestId('app-header-start'))
  const end = within(screen.getByTestId('app-header-end'))
  const StartItem = () => <span>Projects</span>
  const EndItem = () => <button>Account</button>
  await act(async () => {
    await registry!.replace(contributions, [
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
    [...start.getByText('Projects').parentElement!.children].map(
      (item) => item.textContent
    )
  ).toEqual(['Projects', APP_NAME])
  expect(end.getByRole('button', { name: 'Account' })).toBeInTheDocument()
  expect(
    start.queryByRole('button', { name: 'Account' })
  ).not.toBeInTheDocument()
  await act(async () => {
    await registry!.replace(contributions, [])
  })
  expect(start.queryByText('Projects')).not.toBeInTheDocument()
  expect(start.getByText(APP_NAME)).toBeVisible()
  expect(end.queryByRole('button', { name: 'Account' })).not.toBeInTheDocument()
})
