import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { KeeperAppearance } from '@src/lib/playground/keeperAppearance'
import { validReferences } from '@src/lib/playground/referenceFiles'
import { BrowserWindow } from 'electron'

// Runs in an empty, sandboxed parent without a preload. The only frame that
// receives game code has an opaque origin and the normal packaged world CSP.
export function renderDraft(
  script: string,
  boot: boolean,
  appearance?: KeeperAppearance
) {
  return new Promise((resolve, reject) => {
    const frame = document.querySelector('iframe')
    if (!frame || !frame.contentWindow) {
      return reject(new Error('Missing game frame'))
    }
    const { port1, port2 } = new MessageChannel()
    let checking = false
    let probe: number | undefined
    const finish = (value: unknown) => {
      window.clearTimeout(probe)
      port1.onmessage = null
      port1.close()
      // Stop the game's animation loop before sending images back to main.
      frame.remove()
      resolve(value)
    }
    port1.onmessage = ({ data }) => {
      if (data.type === 'fault') {
        finish(
          typeof data.value === 'string'
            ? data.value.slice(0, 350)
            : 'Game render failed'
        )
      } else if (!boot && data.type === 'preview') {
        finish(data.value)
      } else if (boot && data.type === 'ready' && !checking) {
        checking = true
        // ready() can run before the first animation tick. Keep listening
        // through startup and require an answer from the running game.
        probe = window.setTimeout(() => {
          probe = undefined
          port1.postMessage({ type: 'snapshot', id: 1 })
        }, 100)
      } else if (
        checking &&
        probe === undefined &&
        data.type === 'result' &&
        data.id === 1 &&
        data.value === 'ok'
      ) {
        finish([])
      }
    }
    frame.contentWindow.postMessage(
      {
        type: 'start-world',
        script,
        saved: '[]',
        preview: !boot,
        boot,
        appearance,
      },
      '*',
      [port2]
    )
  })
}

// Different project tabs can edit at the same time. Only one hidden WebGL
// game may run at once, including visual previews and startup repair attempts.
let rendering: Promise<void> | undefined

export async function previewDraft(
  script: string,
  signal: AbortSignal,
  directory = __dirname,
  mode: 'boot' | 'preview' = 'preview',
  appearance?: KeeperAppearance
) {
  signal.throwIfAborted()
  const { promise: stopped, reject } = Promise.withResolvers<never>()
  const abort = () => reject(signal.reason)
  signal.addEventListener('abort', abort, { once: true })
  let release: (() => void) | undefined
  try {
    while (rendering) {
      await Promise.race([rendering, stopped])
      signal.throwIfAborted()
    }
    const slot = Promise.withResolvers<undefined>()
    rendering = slot.promise
    release = () => slot.resolve(undefined)
    return await runPreview(
      script,
      directory,
      mode === 'boot',
      stopped,
      reject,
      appearance
    )
  } finally {
    signal.removeEventListener('abort', abort)
    if (release) {
      rendering = undefined
      release()
    }
  }
}

async function runPreview(
  script: string,
  directory: string,
  boot: boolean,
  stopped: Promise<never>,
  reject: (error: Error) => void,
  appearance?: KeeperAppearance
) {
  // Boot only needs a real first draw and a responsive game. Keep the
  // aspect ratio but leave the full-size buffer for screenshots.
  const win = new BrowserWindow({
    show: false,
    width: boot ? 512 : 1024,
    height: boot ? 340 : 680,
    useContentSize: true,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  })
  const timer = setTimeout(
    () =>
      reject(
        new Error(
          'The draft timed out after 25 seconds. Check the game calls playground.ready() after its first draw.'
        )
      ),
    25000
  )
  async function run() {
    const wc = win.webContents
    wc.setAudioMuted(true)
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('will-navigate', (event) => event.preventDefault())
    const world = pathToFileURL(join(directory, 'world.html')).href
    wc.on('will-frame-navigate', (event) => {
      if (event.url !== world) {
        event.preventDefault()
      }
    })
    wc.on('render-process-gone', () =>
      reject(new Error('The draft renderer stopped before startup completed.'))
    )
    await win.loadFile(join(directory, 'draft.html'))
    if (win.isDestroyed()) {
      return
    }
    return wc.executeJavaScript(
      '(' +
        renderDraft.toString() +
        ')(' +
        JSON.stringify(script) +
        ',' +
        String(boot) +
        ',' +
        JSON.stringify(appearance ?? {}) +
        ')'
    )
  }
  try {
    const images: unknown = await Promise.race([run(), stopped])
    if (typeof images === 'string') {
      return Promise.reject(
        new Error(
          'Draft runtime error: ' +
            images.slice(0, 350).replace(/\s+/g, ' ').trim()
        )
      )
    }
    if (!images || !validReferences(images)) {
      return Promise.reject(new Error('The draft returned an invalid preview.'))
    }
    return images
  } finally {
    clearTimeout(timer)
    if (!win.isDestroyed()) {
      win.destroy()
    }
  }
}
