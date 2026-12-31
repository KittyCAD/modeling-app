import { beforeEach, describe, expect, it, vi } from 'vitest'

import { setMenuItemEnabled } from '@src/menu'

const { getApplicationMenu, buildFromTemplate } = vi.hoisted(() => ({
  getApplicationMenu: vi.fn(),
  buildFromTemplate:
    vi.fn<(items: Electron.MenuItemConstructorOptions[]) => void>(),
}))

vi.mock('electron', () => ({
  app: {
    name: 'Zoo Design Studio',
  },
  Menu: {
    buildFromTemplate,
    getApplicationMenu,
    setApplicationMenu: vi.fn(),
  },
}))

describe('setMenuItemEnabled', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('updates the enabled state for an existing menu item', () => {
    const menuItem = { enabled: true }
    const getMenuItemById = vi.fn(() => menuItem)
    const menu = { getMenuItemById }

    setMenuItemEnabled(menu, 'View.Standard views.Reset view', false)

    expect(getMenuItemById).toHaveBeenCalledWith(
      'View.Standard views.Reset view'
    )
    expect(menuItem.enabled).toBe(false)
  })

  it('does nothing when the menu item is not in the current menu', () => {
    const getMenuItemById = vi.fn(() => undefined)
    const menu = { getMenuItemById }

    expect(() =>
      setMenuItemEnabled(menu, 'missing-menu-id', false)
    ).not.toThrow()
    expect(getMenuItemById).toHaveBeenCalledWith('missing-menu-id')
  })
})

it('delivers contributed File commands only to the focused owner', async () => {
  const { buildAndSetMenuForProjectPage } = await import('@src/menu')
  const send = vi.fn()
  const owner = {
    isDestroyed: () => false,
    isFocused: vi.fn(() => false),
    webContents: { send },
    setMenu: vi.fn(),
  }
  buildAndSetMenuForProjectPage(
    owner as unknown as Electron.BrowserWindow,
    {} as Parameters<typeof buildAndSetMenuForProjectPage>[1],
    'workspace',
    [{ menu: 'File', label: 'New Tab', enabled: true, id: 'File.newTab' }]
  )
  const template = buildFromTemplate.mock.calls[0][0]
  const file = template.find((item) => item.label === 'File')
  const items = file?.submenu as Electron.MenuItemConstructorOptions[]
  const tab = items.find((item) => item.id === 'command.File.newTab')
  const click = () => tab?.click?.({} as Electron.MenuItem, undefined, {})
  click()
  expect(send).not.toHaveBeenCalled()
  owner.isFocused.mockReturnValue(true)
  click()
  expect(send).toHaveBeenCalledExactlyOnceWith(
    'invoke-menu-command',
    'File.newTab'
  )
})
