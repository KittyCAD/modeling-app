import type { MachinesListing } from 'components/MachineManagerProvider'
import 'electron'
import type { Stats } from 'fs'
import type { StatOptions } from '@src/lib/fs-zds/interface'
import type fs from 'node:fs/promises'
import type path from 'path'
import type { AutoUpdateDownloadProgress } from '@src/lib/autoUpdate'
import type { ElectronLifecycleReport } from '@src/lib/electronLifecycle'
import type { PluginIpcChannel } from '@src/registry/pluginIpc'
import type { dialog, shell } from 'electron'
import type { WebContentSendPayload } from 'menu/channels'
import type { ZooLabel } from 'menu/roles'

// Extend the interface with additional custom properties
declare module 'electron' {
  interface Menu {
    label?: ZooLabel
  }
}

type EnvFn = (value?: string) => string

export type DeviceFlowAuthorization = {
  userCode: string
  verificationUri: string
}

export type StepFallbackInput = 'blank' | 'kangaroo_partial' | 'search_pending'
export type StepCreditRequest = {
  needsCredits: true
  fallbackInput?: StepFallbackInput
}
export type StepCascadeMode =
  | boolean
  | 'verify-native'
  | 'check-native-repair'
  | 'repair-native'
export type StepRepairCheck = {
  repairState: 'available' | 'recoverable' | 'unavailable'
  error?: string
}

export interface IElectronAPI {
  stepCascade?: {
    requiresNativeValidation: boolean
    requiresDesktopValidation?: boolean
    run: (
      id: string,
      attempt: number,
      mode: StepCascadeMode,
      source: Uint8Array,
      expectedFiles?: Record<string, string>
    ) => Promise<
      | StepCreditRequest
      | StepRepairCheck
      | {
          files: Record<string, string>
          summary: string
          nativeVerified?: boolean
          desktopVerified?: boolean
        }
    >
    cancel: (id: string) => Promise<void>
  }
  drainElectronLifecycleReports: () => Promise<ElectronLifecycleReport[]>
  onElectronLifecycleReportAvailable: (callback: () => void) => () => void
  resizeWindow: (width: number, height: number) => Promise<void>
  open: typeof dialog.showOpenDialog
  save: typeof dialog.showSaveDialog
  openExternal: typeof shell.openExternal
  openInNewWindow: (name: string) => void
  showInFolder: typeof shell.showItemInFolder
  pluginIpc: {
    invoke: <T>(channel: PluginIpcChannel, payload?: unknown) => Promise<T>
    syncActivePlugins: (pluginIds: readonly string[]) => Promise<void>
  }
  /** Require to be called first before {@link loginWithDeviceFlow} */
  startDeviceFlow: (host: string) => Promise<DeviceFlowAuthorization>
  /** Registered by first calling {@link startDeviceFlow}, which sets up the device flow handle */
  loginWithDeviceFlow: () => Promise<string>
  cancelDeviceFlow: () => Promise<void>
  platform: typeof process.env.platform
  arch: typeof process.env.arch
  version: typeof process.env.version
  watchFileOn: (
    path: string,
    key: string,
    callback: (eventType: string, path: string) => void,
    options?: { depth?: number }
  ) => void
  readFile: typeof fs.readFile
  readFileBounded: (path: string, maxBytes: number) => Promise<Uint8Array>
  watchFileOff: (path: string, key: string) => void
  writeFile: (path: string, data: string | Uint8Array) => Promise<undefined>
  readdir: (path: string) => Promise<string[]>
  getPath: (
    name: 'appData' | 'documents' | 'home' | 'userData'
  ) => Promise<string>
  rm: typeof fs.rm
  access: typeof fs.access
  stat: (path: string, options?: StatOptions) => Promise<Stats>
  statIsDirectory: (path: string) => Promise<boolean>
  canReadWriteDirectory: (
    path: string
  ) => Promise<{ value: boolean; error: unknown }>
  path: path
  mkdir: typeof fs.mkdir
  path: typeof path
  cp: typeof fs.cp
  // No such thing as fs.mv, but our function will use fs.cp as a fallback
  move: (
    source: string | URL,
    destination: string | URL
  ) => Promise<undefined | Error>
  rename: (prev: string, next: string) => Promise<undefined>
  packageJson: {
    name: string
  }
  os: {
    isMac: boolean
    isWindows: boolean
    isLinux: boolean
  }
  process: {
    env: {
      NODE_ENV: string
      VITE_ZOO_BASE_DOMAIN: string
      VITE_KITTYCAD_WEBSOCKET_URL: string
      VITE_MLEPHANT_WEBSOCKET_URL: string
      VITE_KITTYCAD_API_TOKEN: string // legacy token name
      VITE_ZOO_API_TOKEN: string
    }
  }
  kittycad: (access: string, args: any) => any
  listMachines: (machineApiIp: string) => Promise<MachinesListing>
  getMachineApiIp: () => Promise<string | null>
  getMachineApiRunning: () => Promise<boolean>
  setMachineApiState: (signal: 'on' | 'off') => Promise<boolean>
  onUpdateChecking: (callback: () => void) => Electron.IpcRenderer
  onUpdateNotAvailable: (callback: () => void) => Electron.IpcRenderer
  onUpdateDownloadStart: (
    callback: (value: AutoUpdateDownloadProgress) => void
  ) => Electron.IpcRenderer
  onUpdateDownloadProgress: (
    callback: (value: AutoUpdateDownloadProgress) => void
  ) => Electron.IpcRenderer
  onUpdateDownloaded: (
    callback: (value: { version: string; releaseNotes: string }) => void
  ) => Electron.IpcRenderer
  onUpdateError: (callback: (value: { error: Error }) => void) => Electron
  appRestart: () => void
  appCheckForUpdates: () => Promise<unknown>
  getArgvParsed: () => any
  getAppTestProperty: (propertyName: string) => any

  // Helper functions to create application Menus
  createEditorPageMenu: () => Promise<void>
  createHomePageMenu: () => Promise<any>
  createModelingPageMenu: () => Promise<any>
  createFallbackMenu: () => Promise<any>
  enableMenu(menuId: string): Promise<any>
  disableMenu(menuId: string): Promise<any>
  menuOn: (callback: (payload: WebContentSendPayload) => void) => any
}

declare global {
  interface Window {
    electron: IElectronAPI | undefined
    openExternalLink:
      | ((e: React.MouseEvent<HTMLAnchorElement>) => void)
      | undefined
  }
}
