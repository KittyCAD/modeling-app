import { _electron as electron, expect, test } from '@playwright/test'
import { writeFile } from 'node:fs/promises'
import {
  attachRendererCrashDiagnostics,
  startRendererCrashDiagnostics,
} from '@e2e/playwright/fixtures/electronCrashDiagnostics'
import { ElectronZoo } from '@e2e/playwright/fixtures/fixtureSetup'

test('reports a clean Electron exit before the first window @desktop @macos @windows', async () => {
  const testInfo = test.info()
  await writeFile(testInfo.outputPath('package.json'), '{"main":"main.cjs"}')
  await writeFile(testInfo.outputPath('main.cjs'), '')
  const fixture = new ElectronZoo({ appDirectory: testInfo.outputDir })
  try {
    await Promise.all([
      expect(fixture.createInstanceIfMissing(testInfo)).rejects.toThrow(
        'Electron exited before first window (0)'
      ),
      expect
        .poll(() => Boolean(fixture.electron), { timeout: testInfo.timeout })
        .toBe(true)
        .then(() => fixture.electron.close()),
    ])
  } finally {
    await fixture.dispose(testInfo)
  }
})

test('retains native renderer exit evidence after a crash @desktop @macos @windows', async ({}, testInfo) => {
  const entrypoint = testInfo.outputPath('main.cjs')
  await writeFile(
    entrypoint,
    `
    const { app, BrowserWindow } = require('electron');
    app.whenReady().then(() => {
      const window = new BrowserWindow({ show: false });
      window.loadURL('data:text/html,<title>Crash diagnostics fixture</title>');
    });
  `
  )
  const application = await electron.launch({
    args: [entrypoint, '--no-sandbox'],
  })
  try {
    const page = await application.firstWindow()
    await expect(page).toHaveTitle('Crash diagnostics fixture')
    await startRendererCrashDiagnostics(application)
    // Reusing the fixture must not accumulate listeners.
    await startRendererCrashDiagnostics(application)
    const nativeExit = await application.evaluate(
      async ({ app, BrowserWindow }) => {
        const gone = new Promise<{ reason: string; exitCode: number }>(
          (resolve) => {
            app.once('render-process-gone', (_event, _contents, details) =>
              resolve(details)
            )
          }
        )
        BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer()
        return await gone
      }
    )
    await attachRendererCrashDiagnostics(application, testInfo)
    expect(testInfo.attachments).toHaveLength(1)
    expect(testInfo.attachments[0].name).toBe('electron-renderer-failures')
    const failures = JSON.parse(String(testInfo.attachments[0].body))
    expect(failures).toHaveLength(1)
    expect(['crashed', 'killed']).toContain(nativeExit.reason)
    expect(failures[0]).toMatchObject({
      reason: nativeExit.reason,
      exitCode: nativeExit.exitCode,
    })
    expect(Number.isNaN(Date.parse(failures[0].occurredAt))).toBe(false)
    await attachRendererCrashDiagnostics(application, testInfo)
    expect(testInfo.attachments).toHaveLength(1)
    await startRendererCrashDiagnostics(application)
    await attachRendererCrashDiagnostics(application, testInfo)
    expect(testInfo.attachments).toHaveLength(1)
  } finally {
    await application.close()
  }
})

test('concurrent Electron fixtures use distinct macOS app data roots @macos', async () => {
  const info = test.info()
  await writeFile(info.outputPath('package.json'), '{"main":"main.cjs"}')
  await writeFile(info.outputPath('main.cjs'), '')
  const launch = () => new ElectronZoo({ appDirectory: info.outputDir })
  const fixtures = [launch(), launch()]
  const setup = fixtures.map((fixture) =>
    fixture.createInstanceIfMissing(info).catch((error: Error) => error.message)
  )
  try {
    await expect
      .poll(() => fixtures.every((fixture) => fixture.electron), {
        timeout: info.timeout,
      })
      .toBe(true)
    const launches = await Promise.all(
      fixtures.map(({ electron }) =>
        electron.evaluate(({ app }) => ({
          root: app.getPath('appData'),
          args: process.argv.slice(1).filter((arg) => !arg.startsWith('--')),
        }))
      )
    )
    expect(new Set(launches.map(({ root }) => root)).size).toBe(2)
    for (const { args } of launches) {
      expect(args).toEqual([info.outputDir])
    }
  } finally {
    await Promise.all(fixtures.map((fixture) => fixture.dispose(info)))
  }
  expect(await Promise.all(setup)).toEqual([
    'Electron fixture setup was cancelled',
    'Electron fixture setup was cancelled',
  ])
})
