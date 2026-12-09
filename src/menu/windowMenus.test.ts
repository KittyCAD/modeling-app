import { WindowMenuManager } from '@src/menu/windowMenus'
import type { FileMenuActions } from '@src/menu/fileRole'
import type { BrowserWindow } from 'electron'
import { expect, it, vi } from 'vitest'

const menus = vi.hoisted(() => {
  function buildMenu() {
    const items = new Map(
      ['Feature tree', 'KCL code'].map((label) => [
        `View.Panes.${label}`,
        { label, type: 'checkbox', checked: false },
      ])
    )
    return { getMenuItemById: (id: string) => items.get(id) }
  }
  return {
    buildMenu,
    current: undefined as ReturnType<typeof buildMenu> | undefined,
    focused: undefined as { id: number } | undefined,
  }
})

vi.mock('electron', () => ({
  BrowserWindow: { getFocusedWindow: () => menus.focused },
  Menu: { getApplicationMenu: () => menus.current },
}))

vi.mock('@src/menu/utils', () => ({ isMac: true }))

vi.mock('@src/menu', () => ({
  buildAndSetMenuForModelingPage: () => (menus.current = menus.buildMenu()),
  buildAndSetMenuForFallback: () => (menus.current = menus.buildMenu()),
  buildAndSetMenuForProjectPage: () => (menus.current = menus.buildMenu()),
  setMenuItemEnabled: vi.fn(),
}))

it('keeps pane checkmarks scoped to the owning window across menu rebuilds', () => {
  vi.useFakeTimers()
  try {
    const first = { id: 1 } as BrowserWindow
    const second = { id: 2 } as BrowserWindow
    const manager = new WindowMenuManager({} as FileMenuActions)
    const checked = (window: BrowserWindow, label: string) =>
      manager.getMenuItemSnapshotForWindow(window, `View.Panes.${label}`)
        ?.checked

    menus.focused = first
    manager.setWindowMenuPage(first, 'modeling')
    manager.setOpenPanesForWindow(first, ['feature-tree'])
    expect(checked(first, 'Feature tree')).toBe(true)
    expect(checked(first, 'KCL code')).toBe(false)

    manager.setOpenPanesForWindow(second, ['code'])
    expect(checked(first, 'KCL code')).toBe(false)
    menus.focused = second
    manager.setWindowMenuPage(second, 'modeling')
    expect(checked(second, 'Feature tree')).toBe(false)
    expect(checked(second, 'KCL code')).toBe(true)

    menus.focused = first
    manager.rebuildWindowMenu(first)
    expect(checked(first, 'Feature tree')).toBe(true)
    expect(checked(first, 'KCL code')).toBe(false)
    manager.setOpenPanesForWindow(first, [])
    expect(checked(first, 'Feature tree')).toBe(false)
  } finally {
    vi.useRealTimers()
  }
})
