import type { BrowserWindow, MenuItem } from 'electron'
import { expect, it, vi } from 'vitest'
import { isArray } from '@src/lib/utils'
import { buildAndSetMenuForProjectPage } from '@src/menu'
import { editorEditRole } from '@src/menu/editRole'
import { isAppMenuPage } from '@src/menu/windowMenus'
import type { ZooMenuItemConstructorOptions } from '@src/menu/roles'

const buildFromTemplate = vi.hoisted(() =>
  vi.fn((_template: ZooMenuItemConstructorOptions[]) => ({}))
)
vi.mock('electron', () => ({
  app: { name: 'Zoo Design Studio' },
  Menu: { buildFromTemplate, setApplicationMenu: vi.fn() },
  BrowserWindow: {},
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

it('reserves CmdOrCtrl+W for editor views in the editor window menu', () => {
  const window = { setMenu: vi.fn() } as unknown as BrowserWindow
  const actions = { openNewWindow: vi.fn() }

  buildAndSetMenuForProjectPage(window, actions, 'editor')

  const [template] = buildFromTemplate.mock.lastCall!
  const closeWindow = template
    .flatMap((menu) => (isArray(menu.submenu) ? menu.submenu : []))
    .find((item) => item.role === 'close')
  expect(closeWindow?.accelerator).toBe('CommandOrControl+Shift+W')
})
