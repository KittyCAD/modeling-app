import type { Channel } from '@src/channels'
import type { MenuItemConstructorOptions } from 'electron'

// types for knowing what menu sends what webContent payload
export type MenuLabels =
  | 'Help.Command Palette...'
  | 'Help.Report a bug'
  | 'Help.Replay onboarding tutorial'
  | 'Edit.Undo'
  | 'Edit.Redo'
  | 'Edit.Rename project'
  | 'Edit.Delete project'
  | 'Edit.Change project directory'
  | 'Edit.Edit parameter'
  | 'Edit.Format code'
  | 'File.Create project'
  | 'File.Duplicate project'
  | 'File.Open project'
  | 'File.Import file from URL'
  | 'File.Preferences.User settings'
  | 'File.Preferences.Keybindings'
  | 'File.Preferences.User default units'
  | 'File.Preferences.Theme'
  | 'File.Sign out'
  | 'File.Create new file'
  | 'File.Create new folder'
  | 'File.Add file to project'
  | 'File.Export current part'
  | 'File.Export project archive'
  | 'File.Preferences.Project settings'
  | 'Design.Start sketch'
  | 'Design.Create an offset plane'
  | 'Design.Create a helix'
  | 'Design.Create a parameter'
  | 'Design.Create an additive feature.Extrude'
  | 'Design.Create an additive feature.Revolve'
  | 'Design.Create an additive feature.Sweep'
  | 'Design.Create an additive feature.Loft'
  | 'Design.Apply modification feature.Fillet'
  | 'Design.Apply modification feature.Chamfer'
  | 'Design.Apply modification feature.Shell'
  | 'Design.Insert from project file'
  | 'View.Command Palette...'
  | 'View.Orthographic view'
  | 'View.Perspective view'
  | 'View.Standard views.Right view'
  | 'View.Standard views.Back view'
  | 'View.Standard views.Top view'
  | 'View.Standard views.Left view'
  | 'View.Standard views.Front view'
  | 'View.Standard views.Bottom view'
  | 'View.Standard views.Reset view'
  | 'View.Standard views.Center view on selection'
  | 'View.Named views.Create named view'
  | 'View.Named views.Load named view'
  | 'View.Named views.Delete named view'
  | 'View.Panes.Modeling scene'
  | 'View.Panes.Views'
  | 'View.Workspace.Hybrid CAD'
  | 'View.Workspace.Code CAD'
  | 'View.Workspace.AI CAD'
  | 'View.Panes.Feature tree'
  | 'View.Panes.KCL code'
  | 'View.Panes.Project files'
  | 'View.Panes.Variables'
  | 'View.Panes.Logs'
  | 'View.Panes.Zookeeper'
  | 'View.Panes.Debug'
  | 'View.Standard views'
  | 'View.Named views'
  | 'Design.Create an additive feature'
  | 'Design.Apply modification feature'

export type WebContentSendPayload = {
  menuLabel: MenuLabels
}

type WebContentsSender = {
  send: (channel: Channel, payload: WebContentSendPayload) => void
}

type MenuTargetWindow = {
  webContents: WebContentsSender
}

function isMenuTargetWindow(value: unknown): value is MenuTargetWindow {
  if (typeof value !== 'object' || value === null) {
    return false
  }

  const webContents = Reflect.get(value, 'webContents')
  if (typeof webContents !== 'object' || webContents === null) {
    return false
  }

  return typeof Reflect.get(webContents, 'send') === 'function'
}

// Unable to use declare module 'electron' with the interface of WebContents
// to update the send function. It did not work.
// Need to use a custom wrapper function for this.
// BrowserWindow.webContents instance is different from the WebContents and webContents...?
export const typeSafeWebContentsSend = (
  fallbackWindow: MenuTargetWindow,
  channel: Channel,
  payload: WebContentSendPayload,
  clickedWindow?: unknown
) => {
  const targetWindow = isMenuTargetWindow(clickedWindow)
    ? clickedWindow
    : fallbackWindow
  targetWindow.webContents.send(channel, payload)
}

export function sendMenuAction(
  fallbackWindow: MenuTargetWindow,
  menuLabel: MenuLabels
): NonNullable<MenuItemConstructorOptions['click']> {
  return (_menuItem, clickedWindow) => {
    typeSafeWebContentsSend(
      fallbackWindow,
      'menu-action-clicked',
      { menuLabel },
      clickedWindow
    )
  }
}
