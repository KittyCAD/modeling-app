import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { BrowserWindow, type WebFrameMain } from 'electron'
import { verificationURL } from '@src/lib/manufacturing/verificationConfig'

export function registerCardVerification(
  parent: BrowserWindow,
  studioURL: string
) {
  const studio = parent.webContents
  let cancel: (() => void) | undefined

  function isStudio(frame: WebFrameMain | null) {
    return (
      frame === studio.mainFrame && frame.url.split('#', 1)[0] === studioURL
    )
  }

  studio.ipc.on('cancelFactoryCardVerification', (event) => {
    if (isStudio(event.senderFrame)) cancel?.()
  })
  studio.on('did-start-navigation', (event) => {
    if (event.isMainFrame && !event.isSameDocument) cancel?.()
  })
  studio.on('render-process-gone', () => cancel?.())
  studio.once('destroyed', () => cancel?.())

  studio.ipc.handle(
    'verifyFactoryCard',
    async (event, clientSecret: unknown, environment: unknown) => {
      if (
        cancel ||
        !isStudio(event.senderFrame) ||
        typeof clientSecret !== 'string' ||
        !clientSecret ||
        (environment !== 'production' && environment !== 'development')
      ) {
        return false
      }

      const url = verificationURL(environment)
      if (!url?.startsWith('https://')) return false

      const { promise, resolve } = Promise.withResolvers<boolean>()
      const abort = () => resolve(false)
      cancel = abort
      const timeout = setTimeout(abort, 5 * 60 * 1000)
      let child: BrowserWindow | undefined
      try {
        child = new BrowserWindow({
          parent,
          modal: true,
          width: 520,
          height: 700,
          title: 'Verify your card',
          webPreferences: {
            sandbox: true,
            nodeIntegration: false,
            contextIsolation: true,
            devTools: false,
            disableDialogs: true,
            partition: `factory-card-${randomUUID()}`,
            preload: path.join(__dirname, 'cardVerificationPreload.cjs'),
          },
        })
        const page = child.webContents
        const session = page.session
        child.once('closed', abort)
        child.removeMenu()
        session.setPermissionRequestHandler((_, __, respond) => respond(false))
        session.setPermissionCheckHandler(() => false)
        session.on('will-download', (event) => event.preventDefault())
        page.setWindowOpenHandler(() => ({ action: 'deny' }))
        page.on('will-navigate', (event) => event.preventDefault())
        page.on('will-redirect', (event) => {
          if (event.isMainFrame) event.preventDefault()
        })
        page.once('render-process-gone', abort)
        page.ipc.once('factory-card-ready', (event) => {
          if (
            event.senderFrame !== page.mainFrame ||
            event.senderFrame.url !== url
          ) {
            abort()
            return
          }
          page.ipc.once('factory-card-result', (result, verified) => {
            resolve(
              result.senderFrame === page.mainFrame &&
                result.senderFrame.url === url &&
                verified === true
            )
          })
          event.reply('factory-card-secret', clientSecret)
        })
        child.loadURL(url).catch(abort)
        return await promise
      } catch {
        return false
      } finally {
        cancel = undefined
        clearTimeout(timeout)
        if (child && !child.isDestroyed()) child.destroy()
      }
    }
  )
}
