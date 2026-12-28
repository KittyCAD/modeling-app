import { EditorSelection } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
declare global {
  interface Window {
    EditorSelection: typeof EditorSelection
    EditorView: typeof EditorView
  }
}
import type { Signal } from '@preact/signals-core'
import { App } from '@src/lib/app'
import {
  StorageName,
  moduleFsViaModuleImport,
  exposeTestFileSystem,
} from '@src/lib/fs-zds'
import { isPlaywright } from '@src/lib/isPlaywright'
import { zookeeperPromptRunningSignal } from '@src/lib/zookeeper/zookeeperPromptState'
import React from 'react'

declare global {
  interface Window {
    /** Set only under Playwright so tests can drive the Zookeeper prompt state. */
    zookeeperPromptRunningSignal: Signal<boolean>
  }
}

// Earliest as possible point to configure the fs layer.
// In the future we can have the user switch between them at run-time, but
// for now, there is no intention.
let fsModulePromise: Promise<void>
if (window.electron) {
  fsModulePromise = moduleFsViaModuleImport({
    type: StorageName.ElectronFS,
    options: {},
  })
} else {
  fsModulePromise = moduleFsViaModuleImport({
    type: StorageName.OPFS,
    options: {},
  })
}
await fsModulePromise

// This was placed here since it's the highest async-awaited code block.
// ONLY ATTACH WINDOW.FSZDS DURING TESTS! Do not use window.fsZds in app code.
// This is purely for Playwright to use the fs abstraction through
// page.evaluate.
if (typeof window !== 'undefined' && isPlaywright()) {
  window.EditorSelection = EditorSelection
  window.EditorView = EditorView
  exposeTestFileSystem()
}

/**
 * This separates the instantiation of the app used by the frontend codebase
 * from its class definition. This app instance should not be referenced by any tests, but rather
 * created anew.
 */
export const app = App.fromDefaults()
export const AppContext = React.createContext(app)
window.app = app
if (isPlaywright()) {
  window.zookeeperPromptRunningSignal = zookeeperPromptRunningSignal
}

/**
 * Hook to get access to the app instance.
 */
export const useApp = () => React.useContext(AppContext)
