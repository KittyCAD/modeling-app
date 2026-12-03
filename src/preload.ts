import { readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import type { StatOptions } from '@src/lib/fs-zds/interface'
import { readFileBounded } from '@src/lib/fs-zds/readFileBounded'
import os from 'node:os'
import path from 'path'
import type { DeviceFlowAuthorization, StepCascadeMode } from '@root/interface'
import packageJson from '@root/package.json'
import type { MachinesListing } from '@src/lib/MachineManager'
import chokidar from 'chokidar'
import type { IpcRendererEvent } from 'electron'
import { contextBridge, ipcRenderer } from 'electron'

import type { Channel } from '@src/channels'
import type { AutoUpdateDownloadProgress } from '@src/lib/autoUpdate'
import {
  ELECTRON_LIFECYCLE_DRAIN_REPORTS_CHANNEL,
  ELECTRON_LIFECYCLE_REPORT_AVAILABLE_CHANNEL,
  type ElectronLifecycleReport,
} from '@src/lib/electronLifecycle'
import { getAllowedExternalURL } from '@src/lib/externalUrls'
import type { WebContentSendPayload } from '@src/menu/channels'
import {
  PLUGIN_IPC_SYNC_ACTIVE_PLUGINS_CHANNEL,
  type PluginIpcChannel,
  isPluginIpcChannel,
} from '@src/registry/pluginIpc'

const typeSafeIpcRendererOn = (
  channel: Channel,
  listener: (event: IpcRendererEvent, ...args: any[]) => void
) => ipcRenderer.on(channel, listener)

const resizeWindow = (width: number, height: number) =>
  ipcRenderer.invoke('app.resizeWindow', [width, height])
const open = (args: any) => ipcRenderer.invoke('dialog.showOpenDialog', args)
const save = (args: any) => ipcRenderer.invoke('dialog.showSaveDialog', args)
export const openExternal = (url: unknown) => {
  const allowedURL = getAllowedExternalURL(url)
  if (allowedURL instanceof Error) {
    return Promise.reject(allowedURL)
  }

  return ipcRenderer.invoke('shell.openExternal', allowedURL)
}
const openInNewWindow = (url: any) => ipcRenderer.invoke('openInNewWindow', url)
const showInFolder = (path: string) =>
  ipcRenderer.invoke('shell.showItemInFolder', path)
const pluginIpc = {
  invoke: <T>(channel: PluginIpcChannel, payload?: unknown): Promise<T> => {
    if (!isPluginIpcChannel(channel)) {
      return Promise.reject(
        new Error('Plugin IPC channels must start with plugin:')
      )
    }
    if (channel === PLUGIN_IPC_SYNC_ACTIVE_PLUGINS_CHANNEL) {
      return Promise.reject(new Error('Plugin IPC channel is reserved.'))
    }
    return ipcRenderer.invoke(channel, payload)
  },
  syncActivePlugins: (pluginIds: readonly string[]): Promise<void> =>
    ipcRenderer.invoke(PLUGIN_IPC_SYNC_ACTIVE_PLUGINS_CHANNEL, pluginIds),
}
const startDeviceFlow = (host: string): Promise<DeviceFlowAuthorization> =>
  ipcRenderer.invoke('startDeviceFlow', host)
const loginWithDeviceFlow = (): Promise<string> =>
  ipcRenderer.invoke('loginWithDeviceFlow')
const cancelDeviceFlow = (): Promise<void> =>
  ipcRenderer.invoke('cancelDeviceFlow')
const onUpdateDownloaded = (
  callback: (value: { version: string; releaseNotes: string }) => void
) =>
  ipcRenderer.on('update-downloaded', (_event: any, value) => callback(value))
const onUpdateDownloadStart = (
  callback: (value: AutoUpdateDownloadProgress) => void
) =>
  ipcRenderer.on('update-download-start', (_event: any, value) =>
    callback(value)
  )
const onUpdateDownloadProgress = (
  callback: (value: AutoUpdateDownloadProgress) => void
) =>
  ipcRenderer.on('update-download-progress', (_event: any, value) =>
    callback(value)
  )
const onUpdateChecking = (callback: () => void) =>
  ipcRenderer.on('update-checking', (_event: any) => callback())
const onUpdateNotAvailable = (callback: () => void) =>
  ipcRenderer.on('update-not-available', (_event: any) => callback())
const onUpdateError = (callback: (value: Error) => void) =>
  ipcRenderer.on('update-error', (_event: any, value) => callback(value))
const appRestart = () => ipcRenderer.invoke('app.restart')
const appCheckForUpdates = () => ipcRenderer.invoke('app.checkForUpdates')
const getAppTestProperty = (propertyName: string) =>
  ipcRenderer.invoke('app.testProperty', propertyName)
const getMachineApiRunning = (): Promise<boolean> =>
  ipcRenderer.invoke('machine-api.get-state')
const setMachineApiState = (signal: 'on' | 'off'): Promise<boolean> =>
  ipcRenderer.invoke('machine-api.set-state', signal)
const drainElectronLifecycleReports = (): Promise<ElectronLifecycleReport[]> =>
  ipcRenderer.invoke(ELECTRON_LIFECYCLE_DRAIN_REPORTS_CHANNEL)
const onElectronLifecycleReportAvailable = (callback: () => void) => {
  const subscription = () => callback()
  typeSafeIpcRendererOn(
    ELECTRON_LIFECYCLE_REPORT_AVAILABLE_CHANNEL,
    subscription
  )

  return () => {
    ipcRenderer.removeListener(
      ELECTRON_LIFECYCLE_REPORT_AVAILABLE_CHANNEL,
      subscription
    )
  }
}

const isMac = os.platform() === 'darwin'
const isWindows = os.platform() === 'win32'
const isLinux = os.platform() === 'linux'

let fsWatchListeners = new Map<
  string,
  Map<
    string,
    {
      watcher: ReturnType<typeof chokidar.watch>
      callback: (eventType: string, path: string) => void
    }
  >
>()

const watchFileOn = (
  path: string,
  key: string,
  callback: (eventType: string, path: string) => void,
  options: { depth?: number } = {}
) => {
  let watchers = fsWatchListeners.get(path)
  if (!watchers) {
    watchers = new Map()
  }
  const watcher = chokidar.watch(path, {
    depth: options.depth ?? 1,
    ignoreInitial: true,
  })
  watcher.on('all', callback)
  watchers.set(key, { watcher, callback })
  fsWatchListeners.set(path, watchers)
}
const watchFileOff = (path: string, key: string) => {
  const watchers = fsWatchListeners.get(path)
  if (!watchers) return
  const data = watchers.get(key)
  if (!data) {
    console.warn(
      "Trying to remove a watcher, callback that doesn't exist anymore. Suspicious."
    )
    return
  }
  const { watcher, callback } = data
  watcher.off('all', callback)
  void watcher.close().catch((error) => {
    console.warn('Failed to close file watcher.', error)
  })
  watchers.delete(key)
  if (watchers.size === 0) {
    fsWatchListeners.delete(path)
  } else {
    fsWatchListeners.set(path, watchers)
  }
}
const readFile = fs.readFile
const rename = (prev: string, next: string) => fs.rename(prev, next)
const writeFile = (
  path: string,
  data: string | Uint8Array,
  options?: { flag?: 'w' | 'wx' }
) => fs.writeFile(path, data, { encoding: 'utf-8', flag: options?.flag ?? 'w' })
const readdir = (path: string) => fs.readdir(path, 'utf-8')
const stat = (path: string, options?: StatOptions) => {
  const result =
    options?.followSymlinks === false ? fs.lstat(path) : fs.stat(path)
  return result.catch((e) => Promise.reject(e.code))
}

/**
 * Recursively move a file or folder to a destination
 * using the native Node `.rename` function,
 * creating any folders necessary to do so,
 * and falling back to copy-and-delete if rename fails.
 */
export async function move(
  source: string | URL,
  destination: string | URL
): Promise<undefined | Error> {
  const sourceIsDir = (await fs.stat(source)).isDirectory()

  if (sourceIsDir) {
    const destinationStat = await fs.stat(destination).catch((e) => {
      console.error(e)
      return e
    })
    const destinationIsDir =
      'isDirectory' in destinationStat && destinationStat.isDirectory()
    const destinationIsNotEmpty =
      (await fs.readdir(destination).catch((e) => e)).length !== 0

    if (destinationIsDir && destinationIsNotEmpty) {
      const sourceContents = await fs.readdir(source)
      const bundledContentsResults = await Promise.all(
        sourceContents.map((relPath) =>
          move(
            path.join(source.toString(), relPath),
            path.join(destination.toString(), relPath)
          )
        )
      )
      const bundledContentsErrors = bundledContentsResults.filter(
        (r) => r !== undefined
      )
      if (bundledContentsErrors.length) {
        return new Error(
          `Several errors occurred while attempting move: ${bundledContentsErrors.map((e) => e.message).join(', ')}`
        )
      }
      await fs.rm(source, { recursive: true })
      return undefined
    }
  }

  return fs
    .rename(source, destination)
    .catch(async (e) => {
      if (e.code === 'ENOENT') {
        // We need to make the directories in the destination
        const dirToMake = sourceIsDir
          ? destination
          : destination.toString().split(path.sep).slice(0, -1).join(path.sep)
        await fs.mkdir(dirToMake, { recursive: true })
        return fs.rename(source, destination)
      }
      // I want the catch below to catch it
      // eslint-disable-next-line suggest-no-throw/suggest-no-throw
      throw e
    })
    .catch((e) => {
      console.error(e)
      if (e.code === 'EXDEV') {
        // Rename somehow isn't allowed, but copy+delete might be 🤞
        return Promise.all([
          fs.cp(source, destination, {
            recursive: true,
          }),
          fs.rm(source, {
            recursive: true,
          }),
        ])
      }
      return e
    })
}

// Electron has behavior where it doesn't clone the prototype chain over.
// So we need to call stat.isDirectory on this side.
const getPath = async (name: string) => ipcRenderer.invoke('app.getPath', name)

const exposeProcessEnvs = (varNames: Array<string>) => {
  const envs: Record<string, string> = {}
  varNames.forEach((varName) => {
    const envVar = process.env[varName]
    if (envVar) {
      envs[varName] = envVar
    }
  })
  return envs
}

const kittycad = (access: string, args: any) =>
  ipcRenderer.invoke('kittycad', { access, args })

// We could probably do this from the renderer side, but I fear CORS will
// bite our butts.
const listMachines = async (
  machineApiAddr: string
): Promise<MachinesListing> => {
  return fetch(`http://${machineApiAddr}/machines`).then((resp) => {
    return resp.json()
  })
}

const getMachineApiIp = async (): Promise<string | null> =>
  ipcRenderer.invoke('find_machine_api')

const getArgvParsed = () => {
  return ipcRenderer.invoke('argv.parser')
}

// Creating a menu will refresh the state of the menu
// Anything that was enabled will be reset to the hard coded state of the original menu
const createHomePageMenu = async (): Promise<any> => {
  return ipcRenderer.invoke('create-menu', { page: 'project' })
}

// Creating a menu will refresh the state of the menu
// Anything that was enabled will be reset to the hard coded state of the original menu
const createEditorPageMenu = async (): Promise<void> => {
  return ipcRenderer.invoke('create-menu', { page: 'editor' })
}

const createModelingPageMenu = async (): Promise<any> => {
  return ipcRenderer.invoke('create-menu', { page: 'modeling' })
}

// Creating a menu will refresh the state of the menu
// Anything that was enabled will be reset to the hard coded state of the original menu
const createFallbackMenu = async (): Promise<any> => {
  return ipcRenderer.invoke('create-menu', { page: 'fallback' })
}

// Given the active native menu, try to enable the menu item.
const enableMenu = async (menuId: string): Promise<any> => {
  return ipcRenderer.invoke('enable-menu', {
    menuId,
  })
}

// Given the active native menu, try to disable the menu item.
const disableMenu = async (menuId: string): Promise<any> => {
  return ipcRenderer.invoke('disable-menu', {
    menuId,
  })
}

/**
 * Gotcha: Even if the callback function is the same function in JS memory
 * when passing it over the IPC layer it will not map to the same function.
 * this means your .on and .off with the same callback function in memory will
 * not be removed.
 * To remove the listener call the return value of menuOn. It builds a closure
 * of the subscription on the electron side and it will let you remove the listener correctly.
 */
const menuOn = (callback: (payload: WebContentSendPayload) => void) => {
  // Build a new subscription function for the closure below
  const subscription = (event: IpcRendererEvent, data: WebContentSendPayload) =>
    callback(data)
  typeSafeIpcRendererOn('menu-action-clicked', subscription)

  // This is the only way to remove the event listener from the JS side
  return () => {
    ipcRenderer.removeListener('menu-action-clicked', subscription)
  }
}

function requiresNativeValidation() {
  try {
    const config = JSON.parse(
      readFileSync(process.env.ZDS_STEP_CASCADE_CONFIG || '', 'utf8')
    )
    return Boolean(config.native_zoo_cli)
  } catch {
    // A missing launch configuration cannot authorize reuse of a locally scored result.
    return true
  }
}

contextBridge.exposeInMainWorld('electron', {
  stepCascade:
    process.env.ZDS_STEP_CASCADE_RUNNER || process.env.ZDS_STEP_CASCADE_CONFIG
      ? {
          requiresNativeValidation: requiresNativeValidation(),
          requiresDesktopValidation: true,
          run: (
            id: string,
            attempt: number,
            mode: StepCascadeMode,
            bytes: Uint8Array,
            expectedFiles?: Record<string, string>
          ) =>
            ipcRenderer.invoke(
              'step-cascade.run',
              id,
              attempt,
              mode,
              bytes,
              expectedFiles
            ),
          cancel: (id: string) => ipcRenderer.invoke('step-cascade.cancel', id),
        }
      : undefined,
  drainElectronLifecycleReports,
  onElectronLifecycleReportAvailable,
  startDeviceFlow,
  loginWithDeviceFlow,
  cancelDeviceFlow,
  // Passing fs directly is not recommended since it gives a lot of power
  // to the browser side / potential malicious code. We restrict what is
  // exported.
  watchFileOn,
  watchFileOff,
  access: fs.access,
  copyFile: fs.copyFile,
  readFile,
  readFileBounded,
  writeFile,
  readdir,
  rename,
  rm: fs.rm,
  stat,
  mkdir: fs.mkdir,
  move,
  // opens a dialog
  open,
  save,
  // opens the URL
  openExternal,
  openInNewWindow,
  showInFolder,
  pluginIpc,
  getPath,
  packageJson,
  arch: process.arch,
  platform: process.platform,
  version: process.version,
  path: path,
  os: {
    isMac,
    isWindows,
    isLinux,
  },
  // Use this to access dynamic properties from the node side.
  // INTENDED ONLY TO BE USED FOR TESTS.
  getAppTestProperty,
  process: {
    // These are read-only over the boundary.
    env: Object.assign(
      {},
      exposeProcessEnvs([
        'NODE_ENV',
        'VITE_ZOO_BASE_DOMAIN',
        'VITE_ZOO_API_BASE_URL',
        'VITE_KITTYCAD_WEBSOCKET_URL',
        'VITE_ZOOKEEPER_WEBSOCKET_URL',
        'VITE_ZOO_API_TOKEN',
      ])
    ),
  },
  kittycad,
  listMachines,
  getMachineApiIp,
  onUpdateChecking,
  onUpdateNotAvailable,
  onUpdateDownloadStart,
  onUpdateDownloadProgress,
  onUpdateDownloaded,
  onUpdateError,
  appRestart,
  appCheckForUpdates,
  getArgvParsed,
  resizeWindow,
  getMachineApiRunning,
  setMachineApiState,
  createHomePageMenu,
  createEditorPageMenu,
  createModelingPageMenu,
  createFallbackMenu,
  enableMenu,
  disableMenu,
  menuOn,
  cp: fs.cp,
})
