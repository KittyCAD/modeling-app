import { setTimeout as delay } from 'node:timers/promises'
import { isErrorWhitelisted } from '@e2e/playwright/lib/console-error-whitelist'
import { settingsToToml } from '@e2e/playwright/lib/settingsSupport'
import {
  PLAYWRIGHT_PROJECT_DIRECTORY,
  TEST_SETTINGS,
  TEST_SETTINGS_KEY,
  playwrightPluginSettings,
  playwrightProjectLibraries,
} from '@e2e/playwright/storageStates'
import type { Feature } from '@kittycad/lib'
import type { BrowserContext, Page, Request, TestInfo } from '@playwright/test'
import { expect } from '@playwright/test'
import {
  COOKIE_NAME_PREFIX,
  IS_PLAYWRIGHT_KEY,
  TOKEN_PERSIST_KEY,
  VERCEL_PLAYWRIGHT_TOKEN_QUERY_PARAM,
} from '@src/lib/constants'
import { createLayoutWithMetadata } from '@src/lib/layout'
import { playwrightLayoutConfig } from '@src/lib/layout/configs/playwright'
import { isArray } from '@src/lib/utils'
import type { Layout } from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'
import { emptyStatus } from '@src/lib/workspaces/status'
import dotenv from 'dotenv'
import fsp from 'fs/promises'

const NODE_ENV = process.env.NODE_ENV || 'development'

dotenv.config({ path: [`.env.${NODE_ENV}.local`, `.env.${NODE_ENV}`] })

export const token =
  process.env.VITE_ZOO_API_TOKEN || process.env.VITE_KITTYCAD_API_TOKEN || ''

export const PLAYWRIGHT_LAYOUT_CONFIG_NAME = 'test'

export const PLAYWRIGHT_TEST_SCOPE_KEY = 'playwrightTestScope'

export const PLAYWRIGHT_STORAGE_SCOPE_KEY = 'playwrightStorageScope'

export const PLAYWRIGHT_LAYOUT_SETTINGS = {
  layout: {
    configs: {
      [PLAYWRIGHT_LAYOUT_CONFIG_NAME]: JSON.stringify(
        createLayoutWithMetadata(playwrightLayoutConfig)
      ),
    },
  },
} as const

// Keep the test viewport and initially open Code editor consistent across shells.
function modelingWorkspace() {
  const sidebar = [
    area('feature-tree', 'file', 'kcl.feature-tree', true),
    area('bodies', 'file', 'kcl.bodies', true),
    area('code', 'file', 'editors.code'),
    area('files', 'project', 'files', true),
    area('variables', 'file', 'kcl.variables', true),
    area('logs', 'file', 'kcl.logs', true),
    area('debug', 'file', 'kcl.debug', true),
    area('ttc', 'project', 'ttc', true),
    area('named-views', 'file', 'kcl.named-views', true),
  ]
  return JSON.stringify({
    version: 4,
    workspace: 'modeling',
    // Version 1 would migrate the test layout and insert a Libraries column.
    defaultVersion: 2,
    root: {
      kind: 'split',
      id: 'default',
      direction: 'horizontal',
      sizes: [46, 54],
      children: [
        {
          kind: 'split',
          id: 'left-toolbar',
          direction: 'vertical',
          sizes: sidebar.map(() => 1),
          children: sidebar,
        },
        area('modeling-scene', 'file', 'kcl.modeling'),
      ],
    } satisfies Layout,
    statusBar: emptyStatus,
  })
}

export const PERSIST_MODELING_CONTEXT = 'persistModelingContext'

export async function waitForAuthentication(page: Page) {
  // A document reload can finish while Auth still hides the Home route.
  try {
    await page.waitForFunction(() => {
      const snapshot = window.app?.auth.actor.getSnapshot()
      return snapshot !== undefined && !snapshot.matches('checkIfLoggedIn')
    })
  } catch (error) {
    let diagnosticTimeout: ReturnType<typeof setTimeout> | undefined
    try {
      // Bound this failure-only read so a renderer hang cannot block cleanup.
      const diagnostic = await Promise.race([
        page
          .evaluate(() => {
            const snapshot = window.app?.auth.actor.getSnapshot()
            return {
              readyState: document.readyState,
              visibility: document.visibilityState,
              focused: document.hasFocus(),
              appPresent: window.app !== undefined,
              authStatus: snapshot?.status ?? null,
              authState: snapshot?.value ?? null,
              didAuth:
                performance.getEntriesByName('code/didAuth', 'mark').length > 0,
              online: navigator.onLine,
            }
          })
          .catch(() => ({ diagnosticUnavailable: true })),
        new Promise<{ diagnosticUnavailable: true }>((resolve) => {
          diagnosticTimeout = setTimeout(
            () => resolve({ diagnosticUnavailable: true }),
            2000
          )
        }),
      ])
      throw new Error(
        `Home authentication readiness failed: ${JSON.stringify(diagnostic)}`,
        { cause: error }
      )
    } finally {
      if (diagnosticTimeout) clearTimeout(diagnosticTimeout)
    }
  }
  expect(
    await page.evaluate(() => window.app.auth.actor.getSnapshot().value),
    'Home startup requires loggedIn authentication'
  ).toBe('loggedIn')
}

export function homeComposerPrompt(page: Page) {
  return page
    .getByTestId('area-home.composer')
    .getByRole('textbox', { name: 'Ask Zookeeper' })
}

export function homeWorkspace(page: Page) {
  return page
    .locator('main[data-workspace-scope="global"]')
    .locator('[data-workspace-canvas]')
}

// Drain the current save and stop layout writes before replacing the settings
// file or tearing down the Electron document. Reload starts a fresh actor.
export async function stopSettingsWrites(page: Page) {
  await page.waitForFunction(() => {
    const actor = window.app?.settings.actor
    if (!actor?.getSnapshot().matches('idle')) return false
    actor.stop()
    return true
  })
}

export async function waitForAppLoad(page: Page) {
  const home = homeWorkspace(page)
  // Code and Project Workspaces can load without a Modeling Area.
  const project = page
    .getByRole('main', { name: 'Editor views' })
    .locator('[data-workspace-canvas]')
  const ready = home.or(project).first()
  try {
    await expect(ready).toBeVisible({ timeout: 20_000 })
  } catch (error) {
    if (
      process.env.TARGET !== 'web' ||
      page.context().browser()?.browserType().name() !== 'chromium'
    ) {
      throw error
    }
    // Home needs user settings, which wait for Wasm before reading preferences.
    const startup = await Promise.race([
      page.evaluate(async () => {
        const { auth, settings, wasmPromise } = window.app
        return {
          loggedIn: auth.actor.getSnapshot().matches('loggedIn') === true,
          loadingUser:
            settings.actor.getSnapshot().matches('loadingUser') === true,
          // A settled promise wins against null without waiting for a pending one.
          wasm: await Promise.race([wasmPromise, Promise.resolve(null)]).then(
            (module) => (module ? 'ready' : 'pending'),
            () => 'rejected'
          ),
        }
      }),
      delay(500, null, { ref: false }),
    ]).catch(() => null)
    console.warn(
      'Workspace canvas unavailable',
      startup ?? 'startup state unavailable'
    )
    throw error
  }
  // A completed document navigation does not await the app bootstrap
  // or its settings I/O. Fixture callers need the current, loaded actor.
  await page.waitForFunction(
    () => window.app?.settings.actor.getSnapshot().matches('idle'),
    undefined,
    { timeout: 20_000 }
  )
}

export async function waitForWebKitBillingToSettle(page: Page) {
  if (process.env.PLAYWRIGHT_WEBKIT_PERSISTENT_CONTEXT !== '1') {
    return
  }

  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const snapshot = window.app?.billing?.actor.getSnapshot()
          return (
            snapshot?.value === 'waiting' &&
            (snapshot.context.lastFetch !== undefined ||
              snapshot.context.error !== undefined)
          )
        }),
      { timeout: 20_000 }
    )
    .toBe(true)
}

export async function installVercelProtectionBypass(context: BrowserContext) {
  const baseURL = process.env.VERCEL_BASE_URL
  const secret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET
  if (!baseURL || !secret) {
    return
  }

  // Limit bypass to non-production environments
  const { hostname, origin: appOrigin } = new URL(baseURL)
  if (!hostname.endsWith('.dev.zoo.dev')) {
    console.error(`Vercel protection bypass rejected for: ${hostname}`)
    return
  }

  await context.route(
    (url) => url.origin === appOrigin,
    (route) =>
      route.fallback({
        headers: {
          ...route.request().headers(),
          'X-Vercel-Protection-Bypass': secret,
          'X-Vercel-Set-Bypass-Cookie': 'true',
          'X-Vercel-Skip-Toolbar': 'true',
        },
      })
  )
}

export async function waitForAuth(page: Page) {
  if (process.env.VERCEL_BASE_URL) {
    // Replacing a loading preview interrupts WebKit's pending Home imports.
    // setup() already seeds the preview cookie before the first navigation.
    const hasWebKitCookie =
      process.env.PLAYWRIGHT_WEBKIT_PERSISTENT_CONTEXT === '1' &&
      (await page.context().cookies(process.env.VERCEL_BASE_URL)).some(
        ({ name, value }) =>
          name === COOKIE_NAME_PREFIX + 'dev.zoo.dev' && value === token
      )
    if (token && !hasWebKitCookie) {
      await page.goto(`/?${VERCEL_PLAYWRIGHT_TOKEN_QUERY_PARAM}=${token}`)
      await waitForAppLoad(page)
    }
  }

  await page.goto('/')
  await waitForAppLoad(page)
}

export async function mockClientErrorReports(context: BrowserContext) {
  if (process.env.PLAYWRIGHT_WEBKIT_PERSISTENT_CONTEXT === '1') {
    await context.addInitScript(() => {
      const originalFetch = globalThis.fetch.bind(globalThis)
      globalThis.fetch = async (input, init) => {
        const rawUrl =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.href
              : input.url
        const url = new URL(rawUrl, globalThis.location.href)

        // WebKit applies CORS before Playwright can fulfill this cross-origin
        // request, so mock the intentionally triggered report in the page.
        if (url.pathname === '/user/client-errors') {
          return new Response('{}', {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }

        return originalFetch(input, init)
      }
    })
    return
  }

  await context.unroute('**/user/client-errors')
  await context.route('**/user/client-errors', async (route) => {
    // Keep intentionally simulated failures from polluting real dev telemetry.
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({}),
    })
  })
}

const announcementsRoute = (url: URL) => url.pathname === '/announcements'

// settingsOverrides may need to be augmented to take more generic items,
// but we'll be strict for now
export async function setup(
  context: BrowserContext,
  page: Page,
  testInfo?: TestInfo,
  userFeatures: readonly Feature[] = [],
  {
    cloudSyncEnabled = false,
    reload = true,
    mockApiRoutes = true,
    useDefaultWorkspace = testInfo?.tags.includes('@default-workspace') ??
      false,
  }: {
    cloudSyncEnabled?: boolean
    mockApiRoutes?: boolean
    useDefaultWorkspace?: boolean
    reload?: boolean
  } = {}
) {
  const testProjectSettings =
    TEST_SETTINGS.project &&
    typeof TEST_SETTINGS.project === 'object' &&
    !isArray(TEST_SETTINGS.project)
      ? TEST_SETTINGS.project
      : undefined

  // Published Home popups can block interactions even in tests using live APIs.
  await context.unroute(announcementsRoute)
  await context.route(announcementsRoute, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { items: [], next_page: null } })
      : route.fallback()
  )

  // Keep feature grants deterministic even for live engine tests.
  // Staging enables zds_homebase globally, including these tests.
  const grantedFeatures = userFeatures.includes('zds_homebase')
    ? userFeatures
    : ['zds_homebase', ...userFeatures]
  await context.unroute('**/user/features')
  await context.route('**/user/features', (route) =>
    route.fulfill({
      json: { features: grantedFeatures.map((id) => ({ id })) },
    })
  )
  if (mockApiRoutes) {
    await installSlowFsForPlaywright(page)
  } else {
    // Electron reuses its context. Remove previous tests' API interceptions
    // before any init script reloads the app for this live test.
    await context.unroute('**/user/client-errors')
    await page.unroute('**/user/features')
    await page.unroute('**/user/client-errors')
  }

  await page.addInitScript(
    async ({
      token,
      modelingWorkspace,
      settingsKey,
      settings,
      IS_PLAYWRIGHT_KEY,
      TOKEN_PERSIST_KEY,
      PLAYWRIGHT_TEST_SCOPE_KEY,
      PLAYWRIGHT_STORAGE_SCOPE_KEY,
    }) => {
      // Init scripts also run on opaque startup documents, which cannot use
      // web storage. Electron's file documents still need initialization.
      // Firefox throws SecurityError ("The operation is insecure") for storage
      // access on about:blank / mid-navigation even when origin checks pass.
      if (
        location.protocol === 'about:' ||
        (window.origin === 'null' && location.protocol !== 'file:')
      ) {
        return
      }
      try {
        const testScope = sessionStorage.getItem(PLAYWRIGHT_TEST_SCOPE_KEY)
        const initializedScope = sessionStorage.getItem(
          PLAYWRIGHT_STORAGE_SCOPE_KEY
        )
        if (testScope === null || initializedScope !== testScope) {
          localStorage.clear()
          if (modelingWorkspace)
            localStorage.setItem('zds.workspace.modeling', modelingWorkspace)
          if (testScope !== null) {
            sessionStorage.setItem(PLAYWRIGHT_STORAGE_SCOPE_KEY, testScope)
          }
        }
        localStorage.setItem(TOKEN_PERSIST_KEY, token)
        localStorage.setItem(settingsKey, settings)
        localStorage.setItem(IS_PLAYWRIGHT_KEY, 'true')
        window.addEventListener('beforeunload', () => {
          localStorage.removeItem(IS_PLAYWRIGHT_KEY)
        })
      } catch (error) {
        // Firefox may throw across compartments where instanceof DOMException fails.
        if ((error as { name?: string } | null)?.name !== 'SecurityError') {
          throw error
        }
      }
    },
    {
      token,
      modelingWorkspace: useDefaultWorkspace ? null : modelingWorkspace(),
      settingsKey: TEST_SETTINGS_KEY,
      settings: settingsToToml({
        settings: {
          ...TEST_SETTINGS,
          plugins: playwrightPluginSettings({
            cloudSyncEnabled,
          }),
          ...PLAYWRIGHT_LAYOUT_SETTINGS,
          app: {
            appearance: {
              ...TEST_SETTINGS.app?.appearance,
              theme: 'dark',
            },
            libraries: playwrightProjectLibraries(),
          },
          project: {
            ...testProjectSettings,
            directory: PLAYWRIGHT_PROJECT_DIRECTORY,
          },
        },
      }),
      IS_PLAYWRIGHT_KEY,
      TOKEN_PERSIST_KEY,
      PLAYWRIGHT_TEST_SCOPE_KEY,
      PLAYWRIGHT_STORAGE_SCOPE_KEY,
    }
  )

  const cookies = [
    {
      name: COOKIE_NAME_PREFIX + 'dev.zoo.dev',
      value: token,
      path: '/',
      domain: 'localhost',
      secure: true,
    },
  ]
  if (process.env.VERCEL_BASE_URL) {
    const { hostname } = new URL(process.env.VERCEL_BASE_URL)
    if (hostname.endsWith('.dev.zoo.dev')) {
      cookies.push({
        name: COOKIE_NAME_PREFIX + 'dev.zoo.dev',
        value: token,
        path: '/',
        domain: hostname,
        secure: true,
      })
    }
  }
  await context.addCookies(cookies)

  await installVercelProtectionBypass(context)

  failOnConsoleErrors(page, testInfo)
  // kill animations, speeds up tests and reduced flakiness
  await page.emulateMedia({ reducedMotion: 'reduce' })

  // Electron batches scripts and settings before its final startup navigation.
  if (reload) await page.reload()
}

const slowFsMethodNames = [
  'access',
  'cp',
  'getPath',
  'mkdir',
  'readFile',
  'readdir',
  'rename',
  'rm',
  'stat',
  'writeFile',
] as const

function readNonNegativeIntEnv(name: string) {
  const value = process.env[name]
  if (!value) return 0

  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return 0

  return Math.floor(parsed)
}

async function installSlowFsForPlaywright(page: Page) {
  const delayMs = readNonNegativeIntEnv('E2E_SLOW_FS_MS')
  if (delayMs === 0) return

  const jitterMs = readNonNegativeIntEnv('E2E_SLOW_FS_JITTER_MS')

  await page.addInitScript(
    ({ delayMs, jitterMs, slowFsMethodNames }) => {
      const globalObject = window as any
      const installedKey = '__zooPlaywrightSlowFsInstalled'
      if (globalObject[installedKey]) return

      globalObject[installedKey] = true

      const wrappedKey = Symbol.for('zoo.playwrightSlowFsWrapped')
      const methods = new Set(slowFsMethodNames)

      const delay = () => {
        const jitter =
          jitterMs > 0 ? Math.floor(Math.random() * (jitterMs + 1)) : 0
        return new Promise((resolve) => setTimeout(resolve, delayMs + jitter))
      }

      const looksLikeFsZds = (value: unknown) => {
        if (!value || typeof value !== 'object') return false

        return slowFsMethodNames.every(
          (methodName) => typeof (value as any)[methodName] === 'function'
        )
      }

      const wrapFsZds = <T>(value: T): T => {
        if (!looksLikeFsZds(value)) return value
        if ((value as any)[wrappedKey]) return value

        Object.defineProperty(value, wrappedKey, {
          configurable: false,
          enumerable: false,
          value: true,
        })

        for (const methodName of methods) {
          const original = (value as any)[methodName]
          if (typeof original !== 'function') continue
          ;(value as any)[methodName] = async function (...args: unknown[]) {
            await delay()
            return original.apply(this, args)
          }
        }

        return value
      }

      const originalAssign = Object.assign
      Object.assign = function (target: any, ...sources: any[]) {
        const result = originalAssign.call(Object, target, ...sources)

        if (
          looksLikeFsZds(result) ||
          sources.some((source) => looksLikeFsZds(source))
        ) {
          wrapFsZds(result)
        }

        return result
      }

      let currentFsZds = wrapFsZds(globalObject.fsZds)
      const currentDescriptor = Object.getOwnPropertyDescriptor(
        globalObject,
        'fsZds'
      )

      if (!currentDescriptor || currentDescriptor.configurable) {
        Object.defineProperty(globalObject, 'fsZds', {
          configurable: true,
          enumerable: true,
          get() {
            return currentFsZds
          },
          set(value) {
            currentFsZds = wrapFsZds(value)
          },
        })
      }
    },
    { delayMs, jitterMs, slowFsMethodNames }
  )
}

function failOnConsoleErrors(page: Page, testInfo?: TestInfo) {
  let mainFrameNavigationRequest: Request | undefined
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      mainFrameNavigationRequest = request
    }
  })
  page.on('load', () => {
    mainFrameNavigationRequest = undefined
  })
  page.on('requestfailed', (request) => {
    if (request === mainFrameNavigationRequest) {
      mainFrameNavigationRequest = undefined
    }
  })

  page.on('pageerror', (exception: any) => {
    if (isErrorWhitelisted(exception)) {
      return
    }
    if (
      testInfo?.project.name === 'webkit' &&
      mainFrameNavigationRequest !== undefined &&
      exception.name === 'Cannot load blob' &&
      exception.message.includes('due to access control checks') &&
      exception.stack?.includes('/src/lib/fs-zds/opfs.ts')
    ) {
      // WebKit reports interrupted OPFS reads from the old document as page
      // errors while it unloads; the replacement document is unaffected.
      return
    }
    // Only disable this environment variable if you want to collect console errors
    if (process.env.FAIL_ON_CONSOLE_ERRORS !== 'false') {
      // Use expect to prevent page from closing and not cleaning up
      expect(`An error was detected in the console: \r\n message:${exception.message} \r\n name:${exception.name} \r\n stack:${exception.stack}

        *Either fix the console error or add it to the whitelist defined in ./lib/console-error-whitelist.ts (if the error can be safely ignored)
        `).toEqual('Console error detected')
    } else {
      // Add errors to `test-results/exceptions.txt` as a test artifact
      fsp
        .appendFile(
          './test-results/exceptions.txt',
          [
            '~~~',
            `triggered_by_test:${
              testInfo?.file + ' ' + (testInfo?.title || ' ')
            }`,
            `name:${exception.name}`,
            `message:${exception.message}`,
            `stack:${exception.stack}`,
            `project:${testInfo?.project.name}`,
            '~~~',
          ].join('\n')
        )
        .catch((err) => {
          console.error(err)
        })
    }
  })
}
