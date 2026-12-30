import {
  closeWindowItem,
  modelingFileRole,
  projectFileRole,
} from '@src/menu/fileRole'
import { BrowserWindow, MenuItem } from 'electron'
import { expect, it, vi } from 'vitest'
import { editorEditRole } from '@src/menu/editRole'
import { isAppMenuPage } from '@src/menu/windowMenus'
import type { ZooMenuItemConstructorOptions } from '@src/menu/roles'

vi.mock('electron', () => ({
  app: { name: 'Zoo Design Studio' },
  Menu: {},
  BrowserWindow: class {
    webContents = { send: vi.fn() }
  },
  MenuItem: class {},
}))

it.each([
  ['Edit.Undo', 'CmdOrCtrl+Z'],
  ['Edit.Redo', 'Shift+CmdOrCtrl+Z'],
] as const)(
  'dispatches %s to the owning renderer instead of native DOM history',
  (id, accelerator) => {
    const send = vi.fn()
    const owner = { webContents: { send } } as unknown as BrowserWindow
    const submenu = editorEditRole(owner)
      .submenu as ZooMenuItemConstructorOptions[]
    const item = submenu.find((entry) => entry.id === id)!
    expect(item.accelerator).toBe(accelerator)
    expect(item.role).toBeUndefined()
    item.click!({} as MenuItem, owner, {})
    expect(send).toHaveBeenCalledExactlyOnceWith('menu-action-clicked', {
      menuLabel: id,
    })
    expect(isAppMenuPage('editor')).toBe(true)
  }
)

it('leaves the close shortcut to the tabbed renderer and keeps the window menu action', () => {
  const close = vi.fn()
  const owner = { close }
  const item = closeWindowItem(owner, true)
  expect(item.role).toBeUndefined()
  expect(item).not.toHaveProperty('accelerator')
  item.click?.()
  expect(close).toHaveBeenCalledOnce()
  expect(closeWindowItem(owner, false).role).toBe('close')
})

it.each([
  ['Home', projectFileRole],
  ['project', modelingFileRole],
] as const)(
  'dispatches File > Convert to KCL once from the %s menu',
  (_, fileRole) => {
    const owner = new BrowserWindow()
    const send = vi.spyOn(owner.webContents, 'send')
    const menu = fileRole(owner, { openNewWindow: vi.fn() })
    if (!menu.submenu || 'items' in menu.submenu)
      throw new Error('Expected file menu items')
    const items = menu.submenu.filter((item) => item.label === 'Convert to KCL')
    expect(items).toHaveLength(1)
    items[0].click!(new MenuItem(items[0]), owner, {})
    expect(send).toHaveBeenCalledExactlyOnceWith('menu-action-clicked', {
      menuLabel: 'File.Convert',
    })
  }
)
