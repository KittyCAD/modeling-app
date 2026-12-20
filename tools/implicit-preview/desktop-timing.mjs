import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from '@playwright/test'

export async function openDesktopTiming({
  executablePath,
  app,
  engine,
  files,
  settings,
  viewport,
  wait,
}) {
  assert.equal(
    process.platform,
    'linux',
    'This harness isolates Linux XDG paths'
  )
  assert.equal(app.hostname, '127.0.0.1')
  assert.equal(engine.hostname, '127.0.0.1')
  const entry = resolve(
    process.env.ZDS_TIMING_ELECTRON_MAIN ??
      'target/desktop-timing-build/main.cjs'
  )
  const root = await mkdtemp(join(tmpdir(), 'zds-desktop-timing-'))
  const config = join(root, 'config')
  const documents = join(root, 'documents')
  const project = join(documents, 'desktop-timing')
  const angle = process.env.ZDS_TIMING_ANGLE
  const vulkan = process.env.ZDS_TIMING_VULKAN === '1'
  assert(!angle || ['gl', 'vulkan'].includes(angle))
  let application
  try {
    await mkdir(project, { recursive: true })
    await mkdir(config)
    await writeFile(
      join(config, 'user-dirs.dirs'),
      `XDG_DOCUMENTS_DIR="${documents}"\n`
    )
    for (const [name, source] of Object.entries(files)) {
      assert(/^[\w-]+\.kcl$/.test(name))
      await writeFile(join(project, name), source)
    }
    application = await electron.launch({
      executablePath,
      cwd: root,
      args: [
        entry,
        '--enable-unsafe-webgpu',
        '--ignore-gpu-blocklist',
        ...(vulkan ? ['--enable-features=Vulkan'] : []),
        ...(angle ? [`--use-angle=${angle}`] : []),
        '--proxy-server=http://127.0.0.1:1',
      ],
      env: {
        ...process.env,
        NODE_ENV: 'development',
        VITE_ZOO_API_TOKEN: 'localhost',
        VITE_ZOO_API_BASE_URL: app.origin,
        VITE_ZOO_BASE_DOMAIN: 'localhost',
        VITE_KITTYCAD_WEBSOCKET_URL: engine.href,
        VITE_ZOOKEEPER_WEBSOCKET_URL: `ws://${app.host}/local-disabled`,
        // Keep the first BrowserWindow inert until the real project navigation.
        ZDS_TIMING_DEV_URL: new URL('/favicon.ico?desktop-timing', app).href,
        XDG_CONFIG_HOME: config,
        XDG_DATA_HOME: join(root, 'data'),
        XDG_CACHE_HOME: join(root, 'cache'),
      },
      timeout: wait,
    })
    const page = await application.firstWindow({ timeout: wait })
    await application.evaluate(({ app }) => {
      globalThis.desktopTimingProcessExits = []
      app.on('child-process-gone', (_event, details) => {
        if (details.type === 'GPU')
          globalThis.desktopTimingProcessExits.push({
            type: details.type,
            reason: details.reason,
            exitCode: details.exitCode,
          })
      })
      app.on('render-process-gone', (_event, _contents, details) => {
        globalThis.desktopTimingProcessExits.push({
          type: 'renderer',
          reason: details.reason,
          exitCode: details.exitCode,
        })
      })
    })
    const desktop = await application.evaluate(({ app }) => ({
      chrome: process.versions.chrome,
      electron: process.versions.electron,
      data: app.getPath('userData'),
    }))
    assert(
      desktop.data.startsWith(config + '/'),
      'Expected isolated desktop profile'
    )
    await mkdir(join(desktop.data, 'envs'), { recursive: true })
    await writeFile(join(desktop.data, 'settings.toml'), settings)
    const window = await application.browserWindow(page)
    await window.evaluate(async (win, viewport) => {
      win.setContentSize(viewport.width, viewport.height)
      win.show()
      win.focus()
    }, viewport)
    return {
      page,
      context: application.context(),
      version: {
        electron: desktop.electron,
        chrome: desktop.chrome,
        angle: angle ?? 'default',
        vulkan,
      },
      editor: new URL(`/#/local/${encodeURIComponent(project)}`, app),
      processExits: () =>
        application.evaluate(() => globalThis.desktopTimingProcessExits),
      graphics: () =>
        application.evaluate(async ({ app }) => {
          const info = await app.getGPUInfo('complete')
          return {
            devices: info.gpuDevice,
            renderer: info.auxAttributes?.glRenderer,
            webgpu: app.getGPUFeatureStatus().webgpu,
          }
        }),
      async capture() {
        // Keep the screenshot to these WebContents instead of the host screen.
        return Buffer.from(
          await window.evaluate(async (win) => {
            let timer
            try {
              const image = await Promise.race([
                win.webContents.capturePage(),
                new Promise((_resolve, reject) => {
                  timer = setTimeout(
                    () => reject(Error('Desktop capture timed out')),
                    10_000
                  )
                }),
              ])
              return image.toPNG().toString('base64')
            } finally {
              clearTimeout(timer)
            }
          }),
          'base64'
        )
      },
      async close() {
        await application.close()
        await rm(root, { recursive: true, force: true })
      },
    }
  } catch (error) {
    await application?.close()
    await rm(root, { recursive: true, force: true })
    throw error
  }
}
