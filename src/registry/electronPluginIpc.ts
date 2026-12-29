import { isArray } from '@src/lib/utils'
import {
  type ElectronPluginContext,
  PLUGIN_IPC_SYNC_ACTIVE_PLUGINS_CHANNEL,
} from '@src/registry/pluginIpc'
import type { IpcMain, WebContents } from 'electron'

export function registerElectronPluginIpc(
  ipcMain: Pick<IpcMain, 'handle'>
): ElectronPluginContext {
  const activePluginIds = new WeakMap<WebContents, ReadonlySet<string>>()

  ipcMain.handle(
    PLUGIN_IPC_SYNC_ACTIVE_PLUGINS_CHANNEL,
    (event, pluginIds: unknown) => {
      if (
        !isArray(pluginIds) ||
        !pluginIds.every(
          (pluginId): pluginId is string => typeof pluginId === 'string'
        )
      ) {
        return Promise.reject(
          new Error('Invalid Electron plugin activation list.')
        )
      }

      activePluginIds.set(event.sender, new Set(pluginIds))
    }
  )

  function isPluginEnabled(pluginId: string, contents: WebContents) {
    return activePluginIds.get(contents)?.has(pluginId) ?? false
  }

  return {
    isPluginEnabled,
    handlePluginInvoke: (pluginId, channel, handler) => {
      ipcMain.handle(channel, (event, ...args) => {
        if (!isPluginEnabled(pluginId, event.sender)) {
          return {
            ok: false,
            error: `The ${pluginId} plugin is disabled.`,
          }
        }

        return handler(event, ...args)
      })
    },
  }
}
