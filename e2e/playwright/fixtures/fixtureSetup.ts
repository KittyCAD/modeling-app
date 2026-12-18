import type { Feature } from '@kittycad/lib'
/* eslint-disable react-hooks/rules-of-hooks */
import type {
  BrowserContext,
  ElectronApplication,
  Page,
  TestInfo,
} from '@playwright/test'
import { _electron as electron } from '@playwright/test'

import fs from 'node:fs'
import path from 'path'
import { PROJECT_FOLDER, SETTINGS_FILE_NAME } from '@src/lib/constants'
import type { DeepPartial } from '@src/lib/types'
import fsp from 'fs/promises'

import type { Settings } from '@rust/kcl-lib/bindings/Settings'

import {
  attachRendererCrashDiagnostics,
  startRendererCrashDiagnostics,
} from '@e2e/playwright/fixtures/electronCrashDiagnostics'
import { CmdBarFixture } from '@e2e/playwright/fixtures/cmdBarFixture'
import { CopilotFixture } from '@e2e/playwright/fixtures/copilotFixture'
import { EditorFixture } from '@e2e/playwright/fixtures/editorFixture'
import { FsFixture } from '@e2e/playwright/fixtures/fsFixture'
import { HomePageFixture } from '@e2e/playwright/fixtures/homePageFixture'
import { ModelingDialogFixture } from '@e2e/playwright/fixtures/modelingDialogFixture'
import { NativeMenuFixture } from '@e2e/playwright/fixtures/nativeMenuFixture'
import { SceneFixture } from '@e2e/playwright/fixtures/sceneFixture'
import { SignInPageFixture } from '@e2e/playwright/fixtures/signInPageFixture'
import { ToolbarFixture } from '@e2e/playwright/fixtures/toolbarFixture'

import { installEngineCassette } from '@e2e/playwright/lib/engine-cassette'
import { matchNativeWebSocketCloseBehavior } from '@e2e/playwright/lib/webSocketClose'
import {
  TEST_SETTINGS,
  geometryOnlyForTestTags,
  playwrightPluginSettings,
  playwrightProjectLibraries,
} from '@e2e/playwright/storageStates'
import {
  PLAYWRIGHT_LAYOUT_SETTINGS,
  PLAYWRIGHT_TEST_SCOPE_KEY,
  waitForAuth,
  setup,
  waitForAppLoad,
  waitForAuthentication,
} from '@e2e/playwright/lib/appSetup'
import { settingsToToml } from '@e2e/playwright/lib/settingsSupport'
import type { ILog } from '@src/lib/debugger'
import { Themes } from '@src/lib/theme'
import { isArray } from '@src/lib/utils'
import { DebugFixture } from '@e2e/playwright/fixtures/debugFixture'
import { FileTreeFixture } from '@e2e/playwright/fixtures/fileTreeFixture'

const TEST_PROJECT_SETTINGS =
  TEST_SETTINGS.project &&
  typeof TEST_SETTINGS.project === 'object' &&
  !isArray(TEST_SETTINGS.project)
    ? TEST_SETTINGS.project
    : undefined

function scopedInitScript(script: unknown, arg: unknown, testScope: string) {
  const serializedArg = arg === undefined ? 'undefined' : JSON.stringify(arg)
  if (serializedArg === undefined) {
    throw new Error('Unable to serialize Playwright init-script argument')
  }

  let invocation: string
  if (typeof script === 'function') {
    invocation = `(${script.toString()})(${serializedArg})`
  } else if (typeof script === 'string') {
    invocation = script
  } else if (
    typeof script === 'object' &&
    script !== null &&
    'content' in script &&
    typeof script.content === 'string'
  ) {
    invocation = script.content
  } else if (
    typeof script === 'object' &&
    script !== null &&
    'path' in script &&
    typeof script.path === 'string'
  ) {
    invocation = fs.readFileSync(script.path, 'utf8')
  } else {
    throw new Error('Unsupported Playwright init script')
  }

  return {
    content: `if (sessionStorage.getItem(${JSON.stringify(
      PLAYWRIGHT_TEST_SCOPE_KEY
    )}) === ${JSON.stringify(testScope)}) { ${invocation} }`,
  }
}

async function selectBrowserProjectLibrary(page: Page) {
  // Browser storage does not read the localStorage TOML seed as an app
  // settings file. Select the local library used by this fixture explicitly.
  await page.waitForFunction(() =>
    window.app?.settings.actor.getSnapshot().matches('idle')
  )
  await page.evaluate((libraries) => {
    window.app.settings.actor.send({
      type: 'set.app.libraries',
      data: { level: 'user', value: libraries },
    })
  }, playwrightProjectLibraries())
  await page.waitForFunction(() =>
    window.app.settings.actor.getSnapshot().matches('idle')
  )
}

export class AuthenticatedApp {
  public readonly page: Page
  public readonly context: BrowserContext
  public readonly testInfo: TestInfo
  public readonly viewPortSize = { width: 1200, height: 500 }
  public electronApp: undefined | ElectronApplication
  public projectDirName: string = ''

  constructor(context: BrowserContext, page: Page, testInfo: TestInfo) {
    this.context = context
    this.page = page
    this.testInfo = testInfo
  }

  async initialise(
    code = '',
    userFeatures: readonly Feature[] = [],
    mockApiRoutes = true
  ) {
    await setup(this.context, this.page, this.testInfo, userFeatures, {
      mockApiRoutes,
    })

    await this.page.addInitScript(async (code) => {
      // WebKit starts on about:blank, where localStorage is unavailable.
      if (window.location.protocol === 'about:') {
        return
      }
      try {
        localStorage.setItem('persistCode', code)
        ;(window as any).playwrightSkipFilePicker = true
      } catch (error) {
        // Firefox can raise SecurityError during navigation.
        if ((error as { name?: string } | null)?.name !== 'SecurityError') {
          throw error
        }
      }
    }, code)

    await this.page.setViewportSize(this.viewPortSize)

    await waitForAuth(this.page)
    await selectBrowserProjectLibrary(this.page)
    if (!mockApiRoutes) await waitForAuthentication(this.page)
  }
  getInputFile = (fileName: string) => {
    return fsp.readFile(
      path.join('rust', 'kcl-lib', 'e2e', 'executor', 'inputs', fileName),
      'utf-8'
    )
  }
}

export interface Fixtures {
  fileTree: FileTreeFixture
  debug: DebugFixture
  cmdBar: CmdBarFixture
  modelingDialog: ModelingDialogFixture
  editor: EditorFixture
  toolbar: ToolbarFixture
  scene: SceneFixture
  homePage: HomePageFixture
  signInPage: SignInPageFixture
  copilot: CopilotFixture
  fs: ReturnType<typeof FsFixture>
  nativeMenu: NativeMenuFixture
  folderSetupFn: (
    cb: (dir: string) => Promise<void>
  ) => Promise<{ dir: string }>
}

export interface ElectronZooLaunchOptions {
  args?: string[]
  appDirectory?: string
  executablePath?: string
}

/** Persist the tagged renderer choice; return whether the setting changed. */
export async function applyTestSceneMode(
  page: Page,
  localRendererEnabled?: boolean
) {
  if (localRendererEnabled === undefined) return false
  await page.waitForFunction(() =>
    window.app?.settings.actor.getSnapshot().matches('idle')
  )
  const changed = await page.evaluate((value) => {
    const actor = window.app.settings.actor
    if (
      actor.getSnapshot().context.modeling.useLocalRenderer.current === value
    ) {
      return false
    }
    actor.send({
      type: 'set.modeling.useLocalRenderer',
      data: { level: 'user', value },
    })
    return true
  }, localRendererEnabled)
  if (!changed) return false
  await page.waitForFunction((value) => {
    const snapshot = window.app.settings.actor.getSnapshot()
    return (
      snapshot.matches('idle') &&
      snapshot.context.modeling.useLocalRenderer.current === value
    )
  }, localRendererEnabled)
  return true
}

export class ElectronZoo {
  private disposed = false
  private disposal: Promise<void> | undefined
  private launching: Promise<ElectronApplication> | undefined
  public rendererCrashed = false
  public available: boolean = true
  public electron!: ElectronApplication
  public firstUrl = ''
  public viewPortSize = { width: 1200, height: 500 }
  public projectDirName = ''

  public page!: Page
  public context!: BrowserContext
  private tracingEnabled = false
  private useLocalRenderer: boolean | undefined
  private deferInitScriptReloads = false

  constructor(private readonly launchOptions: ElectronZooLaunchOptions = {}) {}

  async dispose(testInfo: TestInfo) {
    this.disposed = true
    this.available = false
    if (!this.electron && this.launching) {
      try {
        this.electron = await this.launching
      } catch {
        return
      }
    }
    if (!this.electron) return
    this.disposal ??= (async () => {
      await attachRendererCrashDiagnostics(this.electron, testInfo)
      // Bypass unload handlers in an unresponsive renderer before quitting.
      await Promise.all(
        this.electron
          .windows()
          .map((page) => page.close({ runBeforeUnload: false }))
      )
      await this.electron.close()
    })()
    await this.disposal
  }

  // Help remote end by signaling we're done with the connection.
  // If it takes longer than 10s to stop, just resolve.
  async makeAvailableAgain() {
    // A test may end immediately after a native reload. Resolve the current
    // document's real owner before asking it to release its engine session.
    await this.page.waitForFunction(() =>
      Boolean(window.app?.engineCommandManager)
    )
    await this.page.evaluate(async () => {
      return new Promise((resolve) => {
        if (
          !window.engineCommandManager.connection ||
          !window.engineCommandManager.started ||
          window.engineCommandManager.connection.websocket?.readyState !==
            WebSocket.OPEN
        ) {
          return resolve(undefined)
        }

        window.engineCommandManager.tearDown({
          route: 'user-requested',
          initiatedBy: 'client',
        })

        // Keep polling (per js event tick) until state is Disconnected.
        const timeA = Date.now()
        const checkDisconnected = () => {
          // It's possible we never even created an engineConnection
          // e.g. never left Projects view.
          if (
            !window.engineCommandManager.connection ||
            !window.engineCommandManager.started ||
            window.engineCommandManager.connection.websocket?.readyState ===
              WebSocket.CLOSED
          ) {
            return resolve(undefined)
          }

          if (Date.now() - timeA > 3000) {
            return resolve(undefined)
          }

          setTimeout(checkDisconnected, 1)
        }
        checkDisconnected()
      })
    })

    if (this.tracingEnabled) {
      await this.context.tracing.stopChunk({ path: 'trace.zip' })
    }

    // Only after cleanup we're ready.
    this.available = true
  }

  async createInstanceIfMissing(
    testInfo: TestInfo,
    userFeatures: readonly Feature[] = [],
    setupTimeout = 120_000,
    mockApiRoutes = true
  ) {
    if (this.disposed) {
      throw new Error('Electron fixture has been disposed')
    }
    this.useLocalRenderer = geometryOnlyForTestTags(testInfo.tags)

    // Create or otherwise clear the folder.
    this.projectDirName = testInfo.outputPath('electron-test-projects-dir')

    // We need to expose this in order for some tests that require folder
    // creation and some code below.
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const that = this

    const appDirectory = this.launchOptions.appDirectory
      ? path.resolve(this.launchOptions.appDirectory)
      : undefined
    const executablePath =
      this.launchOptions.executablePath ??
      (process.env.ELECTRON_OVERRIDE_DIST_PATH
        ? process.env.ELECTRON_OVERRIDE_DIST_PATH + 'electron'
        : undefined)
    const options = {
      args: [
        appDirectory ?? '.',
        '--no-sandbox',
        ...(this.launchOptions.args ?? []),
      ],
      ...(appDirectory ? { cwd: appDirectory } : {}),
      timeout: setupTimeout,
      env: {
        ...process.env,
        NODE_ENV: 'test',
      },
      ...(executablePath !== undefined ? { executablePath } : {}),
      ...(process.env.PLAYWRIGHT_RECORD_VIDEO
        ? {
            recordVideo: {
              dir: testInfo.snapshotPath(),
              size: this.viewPortSize,
            },
          }
        : {}),
    }

    // Do this once and then reuse window on subsequent calls.
    if (!this.electron) {
      this.launching = electron.launch(options)
      this.electron = await this.launching
      if (this.disposed) {
        await this.dispose(testInfo)
        throw new Error('Electron fixture setup was cancelled')
      }

      // Mac takes quite a long time to create the first window in CI.
      // Turns out we can't trust firstWindow() either. So loop.
      let timeoutId: ReturnType<typeof setTimeout>
      const tryToGetWindowPage = () =>
        new Promise((resolve, reject) => {
          const fn = () => {
            this.page = this.electron.windows()[0]
            timeoutId = setTimeout(() => {
              if (this.disposed) {
                reject(new Error('Electron fixture setup was cancelled'))
                return
              }
              if (this.page) {
                clearTimeout(timeoutId)
                return resolve(undefined)
              }
              fn()
            }, 0)
          }
          fn()
        })

      await tryToGetWindowPage()

      this.context = this.electron.context()
      await this.context.addInitScript(matchNativeWebSocketCloseBehavior)
      const trace = testInfo.project.use.trace
      this.tracingEnabled =
        trace !== 'off' && !(typeof trace === 'object' && trace.mode === 'off')
      if (this.tracingEnabled) {
        await this.context.tracing.start({ screenshots: true, snapshots: true })
      }

      // We need to patch this because addInitScript will bind too late in our
      // electron tests, never running. Reload to apply scripts added by tests;
      // fixture setup batches them before one final navigation.
      // Intentionally changing `this`, so no need to bind.
      // eslint-disable-next-line @typescript-eslint/unbound-method
      const oldContextAddInitScript = this.context.addInitScript
      this.context.addInitScript = async function (a, b) {
        const disposable = await oldContextAddInitScript.call(
          this,
          scopedInitScript(a, b, that.projectDirName)
        )
        if (!that.deferInitScriptReloads) await that.page.reload()
        return disposable
      }

      // Intentionally changing `this`, so no need to bind.
      // eslint-disable-next-line @typescript-eslint/unbound-method
      const oldPageAddInitScript = this.page.addInitScript
      this.page.addInitScript = async function (a: any, b: any) {
        const disposable = await oldPageAddInitScript.call(
          this,
          scopedInitScript(a, b, that.projectDirName)
        )
        if (!that.deferInitScriptReloads) await that.page.reload()
        return disposable
      }
    }

    // Electron reuses its context; prior tests may have mocked the engine socket.
    await this.context.routeWebSocket('**/ws/modeling/commands**', (socket) => {
      socket.connectToServer()
    })
    await startRendererCrashDiagnostics(this.electron)
    if (this.tracingEnabled) {
      await this.context.tracing.startChunk()
    }

    await this.page.evaluate(
      ({ key, testScope }) => sessionStorage.setItem(key, testScope),
      {
        key: PLAYWRIGHT_TEST_SCOPE_KEY,
        testScope: this.projectDirName,
      }
    )

    // THIS IS ABSOLUTELY NECESSARY TO CHANGE THE PROJECT DIRECTORY BETWEEN
    // TESTS BECAUSE OF THE ELECTRON INSTANCE REUSE.
    await this.stopSettingsWrites()
    await this.electron?.evaluate(({ app }, projectDirName) => {
      // @ts-ignore can't declaration merge see main.ts
      app.testProperty['TEST_SETTINGS_FILE_KEY'] = projectDirName
    }, this.projectDirName)

    // Register all fixture scripts without booting the app between each step.
    // Individual tests retain addInitScript's historical immediate reload.
    this.deferInitScriptReloads = true
    try {
      await setup(this.context, this.page, testInfo, userFeatures, {
        mockApiRoutes,
        reload: false,
      })
    } finally {
      this.deferInitScriptReloads = false
    }

    await this.cleanProjectDir(
      {
        plugins: playwrightPluginSettings({
          zookeeperEnabled: testInfo.tags.includes('@zookeeper'),
        }),
      },
      { reload: false }
    )

    // Create a consistent way to resize the page across electron and web.
    // (lee) I had to do everything in the book to make electron change its
    // damn window size. I succeeded in making it consistently and reliably
    // do it after a whole afternoon.
    this.page.setBodyDimensions = async function (dims: {
      width: number
      height: number
    }) {
      await this.setViewportSize(dims)

      await that.electron?.evaluateHandle(async ({ app }, dims) => {
        // @ts-ignore sorry jon but see comment in main.ts why this is ignored
        await app.resizeWindow(dims.width, dims.height)
      }, dims)

      return this.evaluate(async (dims: { width: number; height: number }) => {
        if (!window.electron) {
          throw new Error('Electron not defined')
        }
        await window.electron?.resizeWindow(dims.width, dims.height)
        window.document.body.style.width = dims.width + 'px'
        window.document.body.style.height = dims.height + 'px'
        window.document.documentElement.style.width = dims.width + 'px'
        window.document.documentElement.style.height = dims.height + 'px'
      }, dims)
    }

    await this.page.setBodyDimensions(this.viewPortSize)

    if (!this.firstUrl) {
      await this.page.getByRole('heading', { name: 'Projects' }).count()
      this.firstUrl = this.page.url()
    }

    // Due to the app controlling its own window context we need to inject new
    // options and context here.
    // NOTE TO LEE: Seems to destroy page context when calling an electron loadURL.
    // await tronApp.electronApp.evaluate(({ app }) => {
    //   return app.reuseWindowForTest();
    // });

    // One full navigation applies the prepared scripts and settings and destroys
    // the previous renderer state. A hash-only goto would preserve that state.
    await this.page.goto(this.firstUrl.split('#')[0])
    await waitForAppLoad(this.page)
    if (!mockApiRoutes) await waitForAuthentication(this.page)
    // Reused Electron windows can reload before the settings file is settled.
    // Verify the live setting before the test opens a modeling scene.
    // A reused Electron window may already have mounted the old renderer.
    if (await applyTestSceneMode(this.page, this.useLocalRenderer)) {
      await this.page.reload()
      await waitForAppLoad(this.page)
      if (!mockApiRoutes) await waitForAuthentication(this.page)
    }
  }

  async cleanProjectDir(
    appSettings?: DeepPartial<Settings>,
    { reload = true }: { reload?: boolean } = {}
  ) {
    await this.stopSettingsWrites()

    try {
      if (fs.existsSync(this.projectDirName)) {
        await fsp.rm(this.projectDirName, { recursive: true })
      }
    } catch (_e) {
      console.error(_e)
    }

    try {
      await fsp.mkdir(this.projectDirName)
    } catch (error: unknown) {
      void error
      // Not a problem if it already exists.
    }

    const tempSettingsFilePath = path.resolve(
      this.projectDirName,
      '..',
      SETTINGS_FILE_NAME
    )

    let settingsOverridesToml = ''

    const appSettingsPlugins =
      appSettings &&
      typeof appSettings.plugins === 'object' &&
      appSettings.plugins !== null &&
      !isArray(appSettings.plugins)
        ? appSettings.plugins
        : {}

    settingsOverridesToml = settingsToToml({
      settings: {
        ...TEST_SETTINGS,
        ...appSettings,
        ...(this.useLocalRenderer === undefined
          ? {}
          : {
              modeling: {
                ...(appSettings?.modeling ?? TEST_SETTINGS.modeling),
                use_local_renderer: this.useLocalRenderer,
              },
            }),
        plugins: {
          ...playwrightPluginSettings(),
          ...appSettingsPlugins,
        },
        ...PLAYWRIGHT_LAYOUT_SETTINGS,
        app: {
          ...TEST_SETTINGS.app,
          libraries: playwrightProjectLibraries(this.projectDirName),
          ...appSettings?.app,
        },
        project: {
          ...TEST_PROJECT_SETTINGS,
          directory: this.projectDirName,
        },
      },
    })
    await fsp.writeFile(tempSettingsFilePath, settingsOverridesToml)
    if (reload) {
      await this.page.reload()
      await waitForAppLoad(this.page)
    }
  }

  private async stopSettingsWrites() {
    // Drain the current save and stop future layout saves before replacing
    // the settings file or changing its destination. Reload restarts the actor.
    await this.page.waitForFunction(() => {
      const actor = window.app?.settings.actor
      if (!actor?.getSnapshot().matches('idle')) return false
      actor.stop()
      return true
    })
  }
}

// If yee encounter this, please try to type it.
type FnUse = any

const fixturesForElectron = {
  page: async (
    { tronApp }: { tronApp: ElectronZoo },
    use: FnUse,
    testInfo: TestInfo
  ) => {
    tronApp.rendererCrashed = false
    const onCrash = () => {
      tronApp.rendererCrashed = true
    }
    tronApp.page.on('crash', onCrash)
    try {
      await use(tronApp.page)
    } finally {
      tronApp.page.off('crash', onCrash)
    }
  },
  context: async (
    { tronApp }: { tronApp: ElectronZoo },
    use: FnUse,
    testInfo: TestInfo
  ) => {
    await use(tronApp.context)
  },
}

const fixturesForWeb = {
  page: async (
    {
      page,
      context,
      userFeatures,
      mockApiRoutes,
      useTestSettings,
    }: {
      page: Page
      context: BrowserContext
      userFeatures: readonly Feature[]
      mockApiRoutes: boolean
      useTestSettings: boolean
    },
    use: FnUse,
    testInfo: TestInfo
  ) => {
    // eslint-disable-next-line @typescript-eslint/unbound-method
    page.setBodyDimensions = page.setViewportSize

    // We do the same thing in ElectronZoo. addInitScript simply doesn't fire
    // at the correct time, so we reload the page and it fires appropriately.
    // Intentionally changing `this`, so no need to bind.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const oldPageAddInitScript = page.addInitScript
    page.addInitScript = async function (...args) {
      // @ts-expect-error
      const disposable = await oldPageAddInitScript.apply(this, args)
      if (page.url() !== 'about:blank') await page.reload()
      return disposable
    }

    // Intentionally changing `this`, so no need to bind.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const oldContextAddInitScript = context.addInitScript
    context.addInitScript = async function (...args) {
      // @ts-expect-error
      const disposable = await oldContextAddInitScript.apply(this, args)
      await page.reload()
      return disposable
    }

    const finishCassette = await installEngineCassette(page, testInfo)
    let setupComplete = false
    try {
      const webApp = new AuthenticatedApp(context, page, testInfo)
      await webApp.initialise('', userFeatures, mockApiRoutes)

      if (useTestSettings) {
        // The web filesystem does not read TEST_SETTINGS from localStorage.
        // Persist the same defaults before tests create projects or reload.
        await page.evaluate((theme) => {
          const settings = window.app.settings.get()
          settings.app.onboardingStatus.user = 'dismissed'
          settings.debug.showPanel.user = true
          settings.debug.showModelingMachineState.user = true
          settings.modeling.defaultUnit.user = 'in'
          settings.modeling.enableSSAO.user = false
          settings.modeling.mouseControls.user = 'Zoo'
          settings.modeling.cameraProjection.user = 'perspective'
          settings.modeling.fixedSizeGrid.user = false
          settings.modeling.gizmoType.user = 'axis'
          settings.textEditor.textWrapping.user = true
          window.app.settings.send({ type: 'Set all settings', settings })
          window.app.settings.send({
            type: 'set.app.theme',
            data: { level: 'user', value: theme },
          })
        }, Themes.Dark)
        await page.waitForFunction(() =>
          window.app.settings.actor.getSnapshot().matches('idle')
        )
      }

      // Web settings live in OPFS; the localStorage seed alone cannot select
      // a renderer. Persist the choice before a modeling scene mounts; no reload
      // is needed on the project library, where no scene has mounted yet.
      await applyTestSceneMode(page, geometryOnlyForTestTags(testInfo.tags))

      setupComplete = true
      await use(page)
    } finally {
      await finishCassette?.(setupComplete)
    }
  },
}

interface IFormattedLog {
  time: number
  message: string
  stack?: string
  label: string
  metadata: any
}

const fixturesBasedOnProcessEnvPlatform = {
  fileTree: async ({ page }: { page: Page }, use: FnUse) => {
    await use(new FileTreeFixture(page))
  },
  debug: async ({ page }: { page: Page }, use: FnUse) => {
    await use(new DebugFixture(page))
  },
  cmdBar: async ({ page }: { page: Page }, use: FnUse) => {
    await use(new CmdBarFixture(page))
  },
  modelingDialog: async ({ page }: { page: Page }, use: FnUse) => {
    await use(new ModelingDialogFixture(page))
  },
  editor: async ({ page }: { page: Page }, use: FnUse) => {
    await use(new EditorFixture(page))
  },
  toolbar: async ({ page }: { page: Page }, use: FnUse) => {
    await use(new ToolbarFixture(page))
  },
  scene: async ({ page }: { page: Page }, use: FnUse, testInfo: TestInfo) => {
    await use(new SceneFixture(page, geometryOnlyForTestTags(testInfo.tags)))
  },
  homePage: async (
    { page, scene }: { page: Page; scene: SceneFixture },
    use: FnUse
  ) => {
    await use(new HomePageFixture(page, scene))
  },
  signInPage: async ({ page }: { page: Page }, use: FnUse) => {
    await use(new SignInPageFixture(page))
  },
  copilot: async ({ page }: { page: Page }, use: FnUse) => {
    await use(new CopilotFixture(page))
  },
  fs: async ({ page }: { page: Page }, use: FnUse) => {
    await use(FsFixture(page))
  },
  nativeMenu: async ({ tronApp }: { tronApp?: ElectronZoo }, use: FnUse) => {
    await use(new NativeMenuFixture(tronApp))
  },
  folderSetupFn: async (
    {
      page,
      fs,
      tronApp,
    }: { page: Page; fs: ReturnType<typeof FsFixture>; tronApp?: ElectronZoo },
    use: FnUse,
    testInfo: TestInfo
  ) => {
    // Different behavior based on if electron on web.
    // This is necessary because folder setup needs to run at a particular point.
    // This forces the page to reload after fs operations.
    let ret
    if (!tronApp) {
      // The persistent WebKit fixture clears its origin storage before each
      // serial test; regular browser contexts isolate OPFS themselves.
      const projects = await fs.getPath('documents')
      const projectDirPath = await fs.resolve(projects, PROJECT_FOLDER)
      ret = async function (fn: (dir: string) => Promise<void>) {
        return fn(projectDirPath)
          .then(() => page.reload())
          .then(() => waitForAppLoad(page))
          .then(() => selectBrowserProjectLibrary(page))
          .then(async () => {
            if (
              await page
                .getByRole('heading', {
                  name: 'Project Libraries',
                  exact: true,
                })
                .isVisible()
            )
              await new HomePageFixture(page).projectsLoaded()
          })
          .then(() => ({
            dir: projectDirPath,
          }))
      }
    } else {
      const projectDirName = testInfo.outputPath('electron-test-projects-dir')
      ret = async function (fn: (dir: string) => Promise<void>) {
        return fn(projectDirName)
          .then(() => page.reload())
          .then(() => waitForAppLoad(page))
          .then(async () => {
            if (
              await page
                .getByRole('heading', {
                  name: 'Project Libraries',
                  exact: true,
                })
                .isVisible()
            )
              await new HomePageFixture(page).projectsLoaded()
          })
          .then(() => ({
            dir: projectDirName,
          }))
      }
    }

    await use(ret)
  },
  _globalAfterEach: [
    async (
      { page, tronApp }: { page: Page; tronApp?: ElectronZoo },
      use: FnUse,
      testInfo: TestInfo
    ) => {
      await use() // <-- runs the actual test

      if (
        tronApp &&
        (testInfo.status === 'timedOut' || tronApp.rendererCrashed)
      ) {
        await tronApp.dispose(testInfo)
        return
      }

      await attachRendererCrashDiagnostics(tronApp?.electron, testInfo)

      const engineLogs: ILog[] = await page
        .evaluate(() => window.engineDebugger?.logs || [])
        .catch(() => [])
      const formattedLogs: IFormattedLog[] = engineLogs.map((log: ILog) => {
        const newLog: IFormattedLog = {
          ...log,
        }
        delete newLog['stack']
        newLog.metadata = JSON.stringify(newLog.metadata, null, 1)
        return newLog
      })

      await testInfo.attach('logs', {
        /**
         * gotcha: this is not actually a string for some unknown reason
         * testInfo.attachments.logs will have body be body: <Buffer 5b 0a 20 20 ...
         * even if I set the contentType to text/plain which is the default
         */
        body: JSON.stringify(formattedLogs, null, 2),
        contentType: 'application/json',
      })
    },
    { auto: true }, // ensures it always runs, no need to opt-in
  ],
}

if (process.env.TARGET === 'web') {
  Object.assign(fixturesBasedOnProcessEnvPlatform, fixturesForWeb)
} else {
  Object.assign(fixturesBasedOnProcessEnvPlatform, fixturesForElectron)
}

export { fixturesBasedOnProcessEnvPlatform }
