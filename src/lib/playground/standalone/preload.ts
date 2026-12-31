import { contextBridge, ipcRenderer } from 'electron'
import {
  PLAYGROUND_CODEX_CHANNEL,
  playgroundClient,
} from '@src/lib/playground/desktop'

contextBridge.exposeInMainWorld('electron', {
  playgroundCodex: playgroundClient(ipcRenderer, (input) =>
    ipcRenderer.invoke(PLAYGROUND_CODEX_CHANNEL, input)
  ),
})
