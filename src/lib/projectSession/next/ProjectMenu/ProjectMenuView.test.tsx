import { Popover } from '@headlessui/react'
import {
  ProjectMenuView,
  type ProjectMenuViewItem,
} from '@src/lib/projectSession/next/ProjectMenu/ProjectMenuView'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(cleanup)

function openMenu(items: readonly ProjectMenuViewItem[]) {
  render(
    <ProjectMenuView
      trigger={<Popover.Button>Project menu</Popover.Button>}
      items={items}
    />
  )
  return userEvent
    .setup()
    .click(screen.getByRole('button', { name: 'Project menu' }))
}

it('places separators between populated groups and keeps actions in each group together', async () => {
  await openMenu([
    { id: 'home', group: 'navigation', Element: 'button', children: 'Home' },
    { id: 'import', group: 'files', Element: 'button', children: 'Import' },
    {
      id: 'settings',
      group: 'settings',
      Element: 'button',
      children: 'Settings',
    },
    { id: 'export', group: 'files', Element: 'button', children: 'Export' },
  ])
  const menu = screen.getByTestId('project-sidebar-menu')
  expect(
    Array.from(menu.querySelectorAll('button,hr')).map((element) =>
      element.tagName === 'HR' ? 'separator' : element.textContent
    )
  ).toEqual(['Settings', 'separator', 'Import', 'Export', 'separator', 'Home'])
})

it('does not insert a separator around a single group or an empty menu', async () => {
  await openMenu([
    { id: 'home', group: 'navigation', Element: 'button', children: 'Home' },
  ])
  expect(
    within(screen.getByTestId('project-sidebar-menu')).queryByRole('separator')
  ).not.toBeInTheDocument()
  cleanup()
  await openMenu([])
  expect(
    within(screen.getByTestId('project-sidebar-menu')).queryByRole('separator')
  ).not.toBeInTheDocument()
})

it('closes after selecting an enabled action and keeps disabled actions inert', async () => {
  const select = vi.fn()
  const unavailable = vi.fn()
  await openMenu([
    {
      id: 'unavailable',
      group: 'files',
      Element: 'button',
      children: 'Unavailable',
      disabled: true,
      onClick: unavailable,
    },
    {
      id: 'open',
      group: 'files',
      Element: 'button',
      children: 'Open',
      onClick: select,
    },
  ])
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Unavailable' }))
  expect(screen.getByTestId('project-sidebar-menu')).toBeVisible()
  expect(unavailable).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Open' }))
  expect(select).toHaveBeenCalledOnce()
  expect(screen.queryByTestId('project-sidebar-menu')).not.toBeInTheDocument()
})
