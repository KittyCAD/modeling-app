import type { BrowserWindow } from 'electron'

import {
  CONVERT_TO_KCL_LABEL,
  EXPORT_MODEL_LABEL,
  EXPORT_PROJECT_ARCHIVE_LABEL,
} from '@src/lib/constants'
import { sendMenuAction } from '@src/menu/channels'
import type { ZooMenuItemConstructorOptions } from '@src/menu/roles'
import { isMac } from '@src/menu/utils'

export type FileMenuActions = {
  openNewWindow: () => void
}

export const newWindowMenuItem = ({
  openNewWindow,
}: FileMenuActions): ZooMenuItemConstructorOptions => ({
  label: 'New Window',
  id: 'File.New window',
  accelerator: 'CommandOrControl+Shift+N',
  click: openNewWindow,
})

const convertMenuItem = (
  mainWindow: BrowserWindow
): ZooMenuItemConstructorOptions => ({
  label: CONVERT_TO_KCL_LABEL,
  id: 'File.Convert',
  click: sendMenuAction(mainWindow, 'File.Convert'),
})

const importProjectMenuItem = (
  mainWindow: BrowserWindow
): ZooMenuItemConstructorOptions => ({
  label: 'Import Project',
  id: 'File.Import project',
  click: sendMenuAction(mainWindow, 'File.Import project'),
})

// Electron's close role installs its own Cmd/Ctrl+W accelerator. In a
// tabbed window the renderer needs that chord, even while editing code.
export function closeWindowItem(
  window: Pick<BrowserWindow, 'close'>,
  tabbed: boolean
) {
  return tabbed
    ? { label: 'Close Window' as const, click: () => window.close() }
    : { role: 'close' as const }
}

export const projectFileRole = (
  mainWindow: BrowserWindow,
  actions: FileMenuActions,
  tabbed = false
): ZooMenuItemConstructorOptions => {
  return {
    label: 'File',
    submenu: [
      newWindowMenuItem(actions),
      { type: 'separator' },
      {
        label: 'Create Project',
        id: 'File.Create project',
        accelerator: 'CommandOrControl+N',
        click: sendMenuAction(mainWindow, 'File.Create project'),
      },
      importProjectMenuItem(mainWindow),
      {
        label: 'Open Project',
        id: 'File.Open project',
        accelerator: 'CommandOrControl+P',
        click: sendMenuAction(mainWindow, 'File.Open project'),
      },
      // TODO electronjs dot org/docs/latest/tutorial/recent-documents
      // Appears to be only Windows and Mac OS specific. Linux does not have support
      { type: 'separator' },
      {
        label: 'Add File to Project',
        id: 'File.Add file to project',
        click: sendMenuAction(mainWindow, 'File.Add file to project'),
      },
      convertMenuItem(mainWindow),
      { type: 'separator' },
      {
        label: 'Preferences',
        submenu: [
          {
            label: 'User Settings',
            id: 'File.Preferences.User settings',
            click: sendMenuAction(mainWindow, 'File.Preferences.User settings'),
          },
          {
            label: 'Keybindings',
            id: 'File.Preferences.Keybindings',
            click: sendMenuAction(mainWindow, 'File.Preferences.Keybindings'),
          },
          {
            label: 'User Default Units',
            id: 'File.Preferences.User default units',
            click: sendMenuAction(
              mainWindow,
              'File.Preferences.User default units'
            ),
          },
          {
            label: 'Theme',
            id: 'File.Preferences.Theme',
            click: sendMenuAction(mainWindow, 'File.Preferences.Theme'),
          },
        ],
      },
      { type: 'separator' },
      // Last in list
      {
        label: 'Sign Out',
        id: 'File.Sign out',
        click: sendMenuAction(mainWindow, 'File.Sign out'),
      },
      isMac ? closeWindowItem(mainWindow, tabbed) : { role: 'quit' },
    ],
  }
}

export const modelingFileRole = (
  mainWindow: BrowserWindow,
  actions: FileMenuActions,
  tabbed = false
): ZooMenuItemConstructorOptions => {
  return {
    label: 'File',
    submenu: [
      newWindowMenuItem(actions),
      { type: 'separator' },
      // TODO: Once a safe command bar create new file and folder is implemented we can turn these on
      {
        label: 'Create Project',
        id: 'File.Create project',
        accelerator: 'CommandOrControl+N',
        click: sendMenuAction(mainWindow, 'File.Create project'),
      },
      importProjectMenuItem(mainWindow),
      {
        label: 'Duplicate Project',
        id: 'File.Duplicate project',
        click: sendMenuAction(mainWindow, 'File.Duplicate project'),
      },
      {
        label: 'Open Project',
        id: 'File.Open project',
        accelerator: 'CommandOrControl+P',
        click: sendMenuAction(mainWindow, 'File.Open project'),
      },
      // TODO electronjs dot org/docs/latest/tutorial/recent-documents
      // Appears to be only Windows and Mac OS specific. Linux does not have support
      { type: 'separator' },
      {
        label: 'Add File to Project',
        id: 'File.Add file to project',
        click: sendMenuAction(mainWindow, 'File.Add file to project'),
      },
      convertMenuItem(mainWindow),
      {
        label: EXPORT_MODEL_LABEL,
        id: 'File.Export current part',
        click: sendMenuAction(mainWindow, 'File.Export current part'),
      },
      {
        label: EXPORT_PROJECT_ARCHIVE_LABEL,
        id: 'File.Export project archive',
        click: sendMenuAction(mainWindow, 'File.Export project archive'),
      },
      { type: 'separator' },
      {
        label: 'Preferences',
        submenu: [
          {
            label: 'Project Settings',
            id: 'File.Preferences.Project settings',
            click: sendMenuAction(
              mainWindow,
              'File.Preferences.Project settings'
            ),
          },
          {
            label: 'User Settings',
            id: 'File.Preferences.User settings',
            click: sendMenuAction(mainWindow, 'File.Preferences.User settings'),
          },
          {
            label: 'Keybindings',
            id: 'File.Preferences.Keybindings',
            click: sendMenuAction(mainWindow, 'File.Preferences.Keybindings'),
          },
          {
            label: 'User Default Units',
            id: 'File.Preferences.User default units',
            click: sendMenuAction(
              mainWindow,
              'File.Preferences.User default units'
            ),
          },
          {
            label: 'Theme',
            id: 'File.Preferences.Theme',
            click: sendMenuAction(mainWindow, 'File.Preferences.Theme'),
          },
        ],
      },
      { type: 'separator' },
      // Last in list
      {
        label: 'Sign Out',
        id: 'File.Sign out',
        click: sendMenuAction(mainWindow, 'File.Sign out'),
      },
      isMac ? closeWindowItem(mainWindow, tabbed) : { role: 'quit' },
    ],
  }
}
