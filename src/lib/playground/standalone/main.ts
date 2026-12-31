import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  createPlaygroundDesktop,
  PLAYGROUND_CODEX_CHANNEL,
} from '@src/lib/playground/desktop'
import {
  createProjectStudio,
  standaloneProject,
} from '@src/lib/playground/projectWorld'
import { previewDraft } from '@src/lib/playground/standalone/draftPreview'
import { keyboardUrl } from '@src/lib/playground/workshopProject'
import { app, BrowserWindow, ipcMain, Menu, shell } from 'electron'

const desktop = createPlaygroundDesktop(() => {
  const { project, ...options } = standaloneProject(
    process.argv.slice(1),
    app.getPath('documents'),
    app.getPath('userData')
  )
  return createProjectStudio(
    project,
    JSON.parse(
      readFileSync(
        join(__dirname, options.legacy ? 'world.json' : 'project.json'),
        'utf8'
      )
    ),
    {
      ...options,
      preview: (script, signal, mode, appearance) =>
        previewDraft(script, signal, __dirname, mode, appearance),
    }
  )
})
const entry = join(__dirname, 'playground.html')
const url = pathToFileURL(entry).href

function openPlayer() {
  const win = new BrowserWindow({
    width: 1360,
    height: 840,
    minWidth: 720,
    minHeight: 480,
    backgroundColor: '#202224',
    title: app.name,
    show: false,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
    },
  })
  const contents = win.webContents
  desktop.attach(contents, url)
  contents.setWindowOpenHandler(({ url: target }) => {
    if (target === keyboardUrl) {
      void shell
        .openExternal(target)
        .catch((error) =>
          console.error('Could not open Zoo Design Studio', error)
        )
    }
    return { action: 'deny' }
  })
  contents.on('will-navigate', (event) => event.preventDefault())
  contents.on('will-frame-navigate', (event) => {
    if (event.url !== pathToFileURL(join(__dirname, 'world.html')).href) {
      event.preventDefault()
    }
  })
  const allowed = (permission: string) =>
    contents.getURL() === url &&
    (permission === 'pointerLock' || permission === 'fullscreen')
  contents.session.setPermissionCheckHandler(
    (source, permission) => source === contents && allowed(permission)
  )
  contents.session.setPermissionRequestHandler((source, permission, done) => {
    done(source === contents && allowed(permission))
  })
  win.once('ready-to-show', () => win.show())
  void win.loadFile(entry)
}

const edition = app.name.slice('Zoo Playground'.length).trim().toLowerCase()
app.setAppUserModelId(`dev.zoo.playground${edition ? `-${edition}` : ''}`)
app.on('window-all-closed', () => app.quit())
void app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  ipcMain.handle(PLAYGROUND_CODEX_CHANNEL, (event, input: unknown) => {
    // Playground is the only workspace in this build. Keep the same window,
    // frame and URL checks as the modeling app's plugin.
    desktop.setEnabled(event, true)
    return desktop.request(event, input)
  })
  openPlayer()
})
