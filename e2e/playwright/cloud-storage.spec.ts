import {
  readEditorCode,
  holdFileRead,
  holdModelingOpen,
} from '@e2e/playwright/lib/editorTestUtils'
import {
  installPausedClock,
  pauseAppClock,
  openLayoutPanes,
} from '@e2e/playwright/lib/appTestUtils'
import {
  DefaultLayoutPaneID,
  defaultLayoutConfig,
} from '@src/lib/layout/configs/default'
import { setZookeeperConversationInProjectTomlContents } from '@src/lib/projectTomlMetadata'
import { expect, test } from '@e2e/playwright/base-test'
import {
  mockClientErrorReports,
  setup,
  waitForAppLoad,
} from '@e2e/playwright/lib/appSetup'
import { mockCloudStorage } from '@e2e/playwright/lib/cloudStorageFixture'
import {
  CLOUD_ENVIRONMENT,
  cloudProjectResponse,
  projectToml,
  zipProject,
} from '@e2e/playwright/lib/cloudProjectTestUtils'
import type { ConversationResultsPage } from '@kittycad/lib'
import { decode } from '@msgpack/msgpack'
import type { Page } from '@playwright/test'

const projectId = '12902000-0000-4000-8000-000000000091'

test.describe(
  'Modeling project drawer',
  { tag: ['@web', '@zookeeper'] },
  () => {
    const otherProjectId = '12902000-0000-4000-8000-000000000093'
    const drawer = (page: Page) =>
      page.getByRole('complementary', { name: 'Project drawer' })
    const otherProject = (page: Page) =>
      drawer(page).getByRole('button', { name: 'Open Gear rack' })

    test.beforeEach(async ({ context, page }, testInfo) => {
      const conversationId = '12902000-0000-4000-8000-000000000094'
      const title = 'Gear rack'
      const prompt = 'Add relief holes'
      const settings = setZookeeperConversationInProjectTomlContents(
        projectToml(title),
        CLOUD_ENVIRONMENT,
        conversationId
      )
      if (settings instanceof Error) throw settings
      await mockClientErrorReports(context)
      await mockCloudStorage(context, {
        additionalProjects: [
          {
            id: otherProjectId,
            title,
            revision: '1',
            files: {
              'main.kcl': '@settings(kclVersion = 3.0)\n',
              'project.toml': settings,
            },
          },
        ],
      })
      await context.route('**/user/project-libraries**', (route) =>
        route.fulfill({ json: { items: [], next_page: null } })
      )
      await page.route('**/ml/conversations?**', (route) =>
        route.fulfill({
          json: {
            items: [
              {
                id: conversationId,
                first_prompt: prompt,
                created_at: '2026-01-01T00:00:00Z',
                updated_at: '2026-01-01T00:00:00Z',
                user_id: '12902000-0000-4000-8000-000000000001',
              },
            ],
          } satisfies ConversationResultsPage,
        })
      )
      await page.routeWebSocket('**/ws/ml/copilot**', () => {})
      await setup(context, page, testInfo, [], { reload: false })

      const file = encodeURIComponent(`/__zoo_cloud__/${projectId}/main.kcl`)
      await page.goto(`/file/${file}`)
      await showProjectDrawer(page)
      await expectSavedChat(page)
    })

    async function showProjectDrawer(page: Page) {
      await expect(page.getByTestId('stream')).toBeVisible({ timeout: 20_000 })
      await page.waitForFunction(() =>
        window.app.settings.actor.getSnapshot().matches('idle')
      )
      // The shared test layout places Zookeeper in the left toolbar.
      await page.evaluate(
        (layout) => window.app.layout.set(layout),
        defaultLayoutConfig
      )
    }
    async function expectSavedChat(page: Page) {
      await expect(otherProject(page)).toBeVisible({ timeout: 15_000 })
      await otherProject(page).focus()
      await expect(
        drawer(page).getByRole('button', {
          name: /Gear rack: Add relief holes/,
        })
      ).toBeVisible()
    }

    test('shows another cloud project’s saved chat after reload', async ({
      page,
    }) => {
      await page.reload()
      await showProjectDrawer(page)
      await expectSavedChat(page)
    })

    test('File units can be selected where the menu overlaps a project card', async ({
      page,
    }) => {
      // Use a short viewport to put the project card behind the open menu.
      await page.setViewportSize({ width: 1100, height: 450 })
      const unitsMenu = page.getByRole('button', { name: 'File units' })
      await unitsMenu.click()
      const feet = page.getByRole('button', { name: 'Feet', exact: true })
      await expect(feet).toBeVisible()

      const card = await otherProject(page).boundingBox()
      const option = await feet.boundingBox()
      if (!card || !option) {
        throw new Error('Expected the card and units option')
      }
      const left = Math.max(card.x, option.x)
      const right = Math.min(card.x + card.width, option.x + option.width)
      const top = Math.max(card.y, option.y)
      const bottom = Math.min(card.y + card.height, option.y + option.height)
      expect(right, 'horizontal overlap').toBeGreaterThan(left)
      expect(bottom, 'vertical overlap').toBeGreaterThan(top)

      await feet.click({
        position: {
          x: (left + right) / 2 - option.x,
          y: (top + bottom) / 2 - option.y,
        },
      })
      await expect(
        page.getByText('Updated per-file units to ft.')
      ).toBeVisible()
    })

    test('restores another project’s saved chat when its settings request fails after reload', async ({
      context,
      page,
    }) => {
      await page.clock.install()
      const releaseSettingsFailure = Promise.withResolvers<undefined>()
      let settingsReadStarted = false
      await context.route(
        (url) =>
          url.pathname.startsWith(`/user/projects/${otherProjectId}/`) &&
          url.pathname.endsWith('/download') &&
          url.searchParams.has('file_ids'),
        async (route) => {
          settingsReadStarted = true
          await releaseSettingsFailure.promise
          return route.fulfill({
            status: 503,
            json: { message: 'Unavailable' },
          })
        },
        { times: 1 }
      )

      try {
        await page.reload()
        await showProjectDrawer(page)
        await expect(
          drawer(page).getByRole('button', {
            name: 'New chat in Cloud memory model',
          })
        ).toBeVisible()
        await expect.poll(() => settingsReadStarted).toBe(true)
        await expect(otherProject(page)).toBeHidden()
        // Polling can refresh the catalog and hide a failure to retry the read.
        await pauseAppClock(page)
        releaseSettingsFailure.resolve(undefined)
        await expectSavedChat(page)
      } finally {
        releaseSettingsFailure.resolve(undefined)
      }
    })
  }
)

test(
  'imports a dropped ZIP into the cloud library shown on Home',
  { tag: ['@web', '@browsers'] },
  async ({ context, page }, testInfo) => {
    test.setTimeout(180_000)
    await mockClientErrorReports(context)
    const remote = await mockCloudStorage(context)
    const library = {
      id: '12902000-0000-4000-8000-000000000092',
      name: 'Shared Designs',
      source: 'zds',
    }
    await context.route('**/user/project-libraries**', (route) =>
      route.fulfill({
        json: { items: [library], next_page: null },
      })
    )
    await setup(context, page, testInfo)
    await page.goto('/home')
    await page
      .getByRole('link', { name: 'Open Shared Designs library' })
      .click({ timeout: 90_000 })
    await expect(
      page.getByRole('heading', { name: 'Shared Designs' })
    ).toBeVisible()

    const code = '@settings(kclVersion = 3.0)\n'
    const zip = await zipProject({ 'Bracket/main.kcl': code })
    const dataTransfer = await page.evaluateHandle(
      (bytes) => {
        const data = new DataTransfer()
        data.items.add(new File([new Uint8Array(bytes)], 'Dropped Bracket.zip'))
        return data
      },
      [...zip]
    )
    try {
      await page
        .getByTestId('home-section')
        .dispatchEvent('drop', { dataTransfer })
    } finally {
      await dataTransfer.dispose()
    }
    await expect(
      page.getByText(
        'Import "Dropped Bracket.zip" into "Shared Designs (Personal)"?'
      )
    ).toBeVisible()
    expect(remote.creates).toHaveLength(0)
    await page.getByTestId('command-bar-submit').click()
    await expect
      .poll(() => remote.creates)
      .toMatchObject([
        {
          title: 'Dropped Bracket',
          files: { 'main.kcl': code },
          metadata: {
            library_id: library.id,
            project_toml_path: 'project.toml',
          },
        },
      ])
  }
)

test(
  'opens a read-only cloud project without initializing project metadata',
  { tag: ['@web', '@browsers', '@zookeeper'] },
  async ({ context, page }, testInfo) => {
    await mockClientErrorReports(context)
    const remote = await mockCloudStorage(context)
    let zookeeperConnections = 0
    await page.routeWebSocket('**/ws/ml/copilot**', () => {
      zookeeperConnections += 1
    })
    remote.project.files['project.toml'] =
      'default_file = "main.kcl"\n[settings.modeling]\nbase_unit = "cm"\n'
    const originalFiles = { ...remote.project.files }
    const project = {
      ...cloudProjectResponse(remote.project),
      library_id: 'dataset',
      access: {
        scope: 'organization',
        can_edit: false,
        can_delete: false,
        can_manage_organization: false,
      },
    }
    await context.route('**/user/project-libraries**', (route) =>
      route.fulfill({
        json: {
          items: [{ id: 'dataset', name: 'Dataset', source: 'org_dataset' }],
          next_page: null,
        },
      })
    )
    await context.route('**/user/projects**', async (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (request.method() === 'GET' && path === `/user/projects/${projectId}`)
        return route.fulfill({ json: project })
      if (request.method() === 'GET' && path === '/user/projects')
        return route.fulfill({ json: { items: [project], next_page: null } })
      return route.fallback()
    })
    await setup(context, page, testInfo)
    await page.goto('/home')
    await waitForAppLoad(page)
    await expect(
      page.getByTestId('project-status-badge').filter({ hasText: 'View-only' })
    ).toBeVisible()
    await expect(page.getByTestId('project-link')).toHaveAccessibleDescription(
      'You have view-only access to this project since you are not the author. Duplicate as your own to get edit access.'
    )
    await page.getByText(remote.project.title, { exact: true }).dblclick()
    await expect(page.locator('.cm-content').first()).toBeVisible()
    await expect(
      page
        .getByTestId('app-header')
        .getByRole('button', { name: 'Create an editable copy' })
    ).toBeVisible()

    await openLayoutPanes(page, DefaultLayoutPaneID.Zookeeper)
    const zookeeper = page.locator(`#${DefaultLayoutPaneID.Zookeeper}-pane`)
    const notice = zookeeper.getByRole('status')
    await expect(notice.getByText('This project is view-only')).toBeVisible()
    await expect(zookeeper.getByRole('alert')).toHaveCount(0)
    await expect(
      zookeeper.getByTestId('ml-ephant-conversation-input')
    ).toBeHidden()
    await notice
      .getByRole('button', { name: 'Create an editable copy' })
      .click()
    await expect(
      page
        .getByTestId('command-bar-wrapper')
        .getByRole('option', { name: 'Personal Cloud', exact: true })
    ).toBeVisible()

    expect(zookeeperConnections).toBe(0)
    expect(remote.uploads).toEqual([])
    expect(remote.project.files).toEqual(originalFiles)
  }
)

test(
  'shows ready cloud projects before the last page loads',
  { tag: ['@web', '@browsers'] },
  async ({ context, page }, testInfo) => {
    await mockClientErrorReports(context)
    const { project } = await mockCloudStorage(context)
    const laterProject = {
      ...project,
      id: '12902000-0000-4000-8000-000000000095',
      title: 'Later cloud project',
    }
    const lastPage = Promise.withResolvers<undefined>()
    await context.route('**/user/project-libraries**', (route) =>
      route.fulfill({ json: { items: [], next_page: null } })
    )
    await context.route('**/user/projects**', async (route) => {
      const url = new URL(route.request().url())
      if (url.pathname !== '/user/projects') return route.fallback()
      if (url.searchParams.get('page_token') === 'last') {
        await lastPage.promise
        return route.fulfill({
          json: {
            items: [cloudProjectResponse(laterProject)],
            next_page: null,
          },
        })
      }
      return route.fulfill({
        json: { items: [cloudProjectResponse(project)], next_page: 'last' },
      })
    })
    await setup(context, page, testInfo)

    try {
      await page.goto('/home')
      const firstProject = page.getByText(project.title, { exact: true })
      const loading = page.getByRole('status', { name: 'Loading projects' })
      await expect(firstProject).toBeVisible({ timeout: 20_000 })
      await expect(loading).toBeVisible()
      await page
        .getByRole('link', { name: 'Open Personal Cloud library' })
        .click()
      await expect(firstProject).toBeVisible()
      await expect(loading).toBeVisible()
      await expect(
        page.getByText(laterProject.title, { exact: true })
      ).toBeHidden()

      lastPage.resolve(undefined)
      await expect(
        page.getByText(laterProject.title, { exact: true })
      ).toBeVisible()
      await expect(loading).toBeHidden()
    } finally {
      lastPage.resolve(undefined)
    }
  }
)

for (const startEmpty of [false, true]) {
  test(
    `shows initial project loading but keeps the ${startEmpty ? 'empty list' : 'project cards'} visible during refresh`,
    { tag: '@web' },
    async ({ context, page }, testInfo) => {
      await mockClientErrorReports(context)
      await mockCloudStorage(context, { startEmpty })
      await context.route('**/user/project-libraries**', (route) =>
        route.fulfill({
          json: {
            items: [
              {
                id: '12902000-0000-4000-8000-000000000092',
                name: 'Shared Designs',
                org_id: '12902000-0000-4000-8000-000000000002',
                source: 'zds',
              },
            ],
            next_page: null,
          },
        })
      )
      await setup(context, page, testInfo)
      let release = Promise.withResolvers<undefined>()
      await context.route('**/user/projects**', async (route) => {
        if (new URL(route.request().url()).pathname === '/user/projects')
          await release.promise
        await route.fallback()
      })
      try {
        await page.goto('/home')
        await waitForAppLoad(page)
        const loading = page.getByRole('status', { name: 'Loading projects' })
        const cloudLibraries = page.getByRole('region', {
          name: 'Cloud Libraries',
        })
        await expect(loading).toBeVisible()
        await expect(cloudLibraries).toBeHidden()
        release.resolve(undefined)
        const refresh = page.getByRole('button', { name: 'Refresh projects' })
        await expect(refresh).toHaveAttribute('aria-busy', 'false')
        await expect(loading).toHaveCount(0)
        await expect(
          cloudLibraries
            .getByRole('region', {
              name: 'Shared Designs library',
              exact: true,
            })
            .getByTestId('project-library-empty')
        ).toBeVisible()
        const personalCloud = cloudLibraries.getByRole('region', {
          name: 'Personal Cloud library',
          exact: true,
        })
        const contents = startEmpty
          ? personalCloud.getByTestId('project-library-empty')
          : personalCloud.getByText('Cloud memory model', { exact: true })
        await expect(contents).toBeVisible()
        release = Promise.withResolvers<undefined>()
        await refresh.click()
        await expect(refresh).toHaveAttribute('aria-busy', 'true')
        await expect(contents).toBeVisible()
        await expect(loading).toHaveCount(0)
        release.resolve(undefined)
        await expect(refresh).toHaveAttribute('aria-busy', 'false')
      } finally {
        release.resolve(undefined)
      }
    }
  )
}

test(
  'refreshes projects only on entry or request, with a five-second button cooldown',
  { tag: '@web' },
  async ({ context, page }, testInfo) => {
    await mockClientErrorReports(context)
    const remote = await mockCloudStorage(context)
    await setup(context, page, testInfo)
    await page.goto('/home')
    await waitForAppLoad(page)
    const refresh = page.getByRole('button', { name: 'Refresh projects' })
    await expect(refresh).toHaveAttribute('aria-busy', 'false')
    await expect(
      page.getByText('Cloud memory model', { exact: true })
    ).toBeVisible()
    await page.clock.install()
    await page.clock.pauseAt(new Date())
    remote.project.title = 'Changed elsewhere'
    await page.getByTestId('home-sort-by-name').click()
    await page.evaluate(() => {
      window.dispatchEvent(new Event('focus'))
      window.dispatchEvent(new Event('online'))
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await page.clock.runFor(60_000)
    await expect(
      page.getByText('Cloud memory model', { exact: true })
    ).toBeVisible()
    await expect(
      page.getByText('Changed elsewhere', { exact: true })
    ).toHaveCount(0)
    await refresh.click()
    await expect(
      page.getByText('Changed elsewhere', { exact: true })
    ).toBeVisible()
    await expect(refresh).toHaveAttribute('aria-busy', 'false')
    await expect(refresh).toBeDisabled()
    await page.clock.runFor(4_999)
    await expect(refresh).toBeDisabled()
    await page.clock.runFor(1)
    await expect(refresh).toBeEnabled()
    await page.getByText('Changed elsewhere', { exact: true }).dblclick()
    await page.locator('.cm-content').first().waitFor({ state: 'visible' })
    remote.project.title = 'Changed while modeling'
    await page.getByTestId('app-logo').click()
    await expect(
      page.getByText('Changed while modeling', { exact: true })
    ).toBeVisible()
  }
)

test(
  'polls revisions and reflects remote edits and deletions without reloading the page',
  { tag: '@web' },
  async ({ context, page }, testInfo) => {
    await mockClientErrorReports(context)
    const remote = await mockCloudStorage(context)
    await setup(context, page, testInfo)
    const root = `/__zoo_cloud__/${projectId}`
    await page.goto(`/file/${encodeURIComponent(`${root}/main.kcl`)}`)
    await waitForAppLoad(page)
    await page.locator('.cm-content').first().waitFor({ state: 'visible' })
    await openLayoutPanes(page, DefaultLayoutPaneID.Files)
    await installPausedClock(page)
    const initialReads = { ...remote.reads }
    await page.clock.runFor(8_000)
    await expect
      .poll(() => remote.reads.metadata)
      .toBeGreaterThan(initialReads.metadata)
    expect(remote.reads.downloads).toBe(initialReads.downloads)

    remote.project.files['main.kcl'] =
      '@settings(kclVersion = 3.0)\n// edited from another client\n'
    remote.project.files['new.kcl'] =
      '@settings(kclVersion = 3.0)\n// new remote file\n'
    remote.project.revision = 'remote-edit'
    // Refocusing performs an immediate check even after backing off.
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.clock.runFor(1)
    await expect(page.locator('.cm-content').first()).toContainText(
      'edited from another client'
    )
    await expect(
      page.getByRole('treeitem', { name: 'new.kcl', exact: true })
    ).toBeVisible()
    expect(remote.reads.downloads).toBe(initialReads.downloads + 1)
    const metadataAfterChange = remote.reads.metadata
    await page.clock.runFor(4_000)
    await expect
      .poll(() => remote.reads.metadata)
      .toBeGreaterThan(metadataAfterChange)

    await page.getByRole('treeitem', { name: 'new.kcl', exact: true }).click()
    await expect(page).toHaveURL(/new\.kcl/)
    delete remote.project.files['new.kcl']
    remote.project.revision = 'remote-delete'
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.clock.runFor(1)
    await expect(page).toHaveURL(/main\.kcl/)
    await expect(
      page.getByRole('treeitem', { name: 'new.kcl', exact: true })
    ).not.toBeVisible()

    await page.getByRole('treeitem', { name: 'parts', exact: true }).click()
    await page.getByRole('treeitem', { name: 'note.md', exact: true }).click()
    await expect(page.locator('#code-pane').getByRole('textbox')).toContainText(
      'original'
    )
    remote.project.files['parts/note.md'] = 'text changed on another client'
    remote.project.revision = 'remote-text'
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.clock.runFor(1)
    await expect(page.locator('#code-pane').getByRole('textbox')).toContainText(
      'text changed on another client'
    )
  }
)

test(
  'keeps repeated remote updates responsive while rebuilding the modeling snapshot',
  { tag: '@web' },
  async ({ context, page }, testInfo) => {
    await mockClientErrorReports(context)
    const remote = await mockCloudStorage(context)
    await setup(context, page, testInfo)
    await page.goto(
      `/file/${encodeURIComponent(`/__zoo_cloud__/${projectId}/main.kcl`)}`
    )
    await page.locator('.cm-content').first().waitFor({ state: 'visible' })
    const release = await page.evaluateHandle(() => {
      const project = window.app.project
      if (!project) throw new Error('Missing project')
      const original = project.reloadFilesFromStorage.bind(project)
      const gate = Promise.withResolvers<undefined>()
      project.reloadFilesFromStorage = async (...args) => {
        await gate.promise
        return original(...args)
      }
      return () => {
        project.reloadFilesFromStorage = original
        gate.resolve(undefined)
      }
    })
    try {
      remote.project.files['main.kcl'] =
        '@settings(kclVersion = 3.0)\n// first external save\n'
      remote.project.revision = 'save-1'
      const firstDownload = remote.reads.downloads + 1
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect.poll(() => remote.reads.downloads).toBe(firstDownload)
      await page.clock.install()
      for (let save = 2; save <= 3; save++) {
        remote.project.files['main.kcl'] =
          `@settings(kclVersion = 3.0)\n// external save ${save}\n`
        remote.project.revision = `save-${save}`
        // Keep the rebuild blocked through seven seconds of browser time.
        await page.clock.fastForward(7_000)
        // New remote revisions must remain observable while Rust rebuilding is blocked.
        await expect
          .poll(() => remote.reads.downloads, {
            timeout: 10_000,
            intervals: [50],
          })
          .toBe(firstDownload + save - 1)
      }
      await release.evaluate((restore) => restore())
      await expect(page.locator('.cm-content').first()).toContainText(
        'external save 3'
      )
    } finally {
      await release.evaluate((restore) => restore())
    }
  }
)

test(
  'pauses cloud polling while hidden or offline and checks immediately on return',
  { tag: '@web' },
  async ({ context, page }, testInfo) => {
    await page.clock.install()
    await mockClientErrorReports(context)
    await mockCloudStorage(context)
    await setup(context, page, testInfo)
    await page.goto(
      `/file/${encodeURIComponent(`/__zoo_cloud__/${projectId}/main.kcl`)}`
    )
    await page.locator('.cm-content').first().waitFor({ state: 'visible' })
    await pauseAppClock(page)
    const probes = await page.evaluateHandle((projectId) => {
      const originalFetch = window.fetch
      let started = 0
      // Publication status uses the same URL; revision probes carry a cancellation signal.
      window.fetch = (input, init) => {
        const url = input instanceof Request ? input.url : input.toString()
        const method =
          init?.method ?? (input instanceof Request ? input.method : 'GET')
        if (
          method === 'GET' &&
          init?.signal &&
          new URL(url, location.href).pathname === `/user/projects/${projectId}`
        ) {
          started += 1
        }
        return originalFetch(input, init)
      }
      return {
        count: () => started,
        restore: () => {
          window.fetch = originalFetch
        },
      }
    }, projectId)
    try {
      for (const state of ['hidden', 'offline']) {
        await page.evaluate((state) => {
          if (state === 'hidden') {
            Object.defineProperty(document, 'visibilityState', {
              configurable: true,
              value: 'hidden',
            })
            document.dispatchEvent(new Event('visibilitychange'))
          } else {
            Object.defineProperty(navigator, 'onLine', {
              configurable: true,
              value: false,
            })
            window.dispatchEvent(new Event('offline'))
          }
        }, state)
        const before = await probes.evaluate((probes) => probes.count())
        await page.clock.runFor(120_000)
        expect(await probes.evaluate((probes) => probes.count())).toBe(before)
        await page.evaluate((state) => {
          if (state === 'hidden') {
            Object.defineProperty(document, 'visibilityState', {
              configurable: true,
              value: 'visible',
            })
            document.dispatchEvent(new Event('visibilitychange'))
          } else {
            Object.defineProperty(navigator, 'onLine', {
              configurable: true,
              value: true,
            })
            window.dispatchEvent(new Event('online'))
          }
        }, state)
        await page.clock.runFor(1)
        await expect
          .poll(() => probes.evaluate((probes) => probes.count()))
          .toBeGreaterThan(before)
      }
    } finally {
      await probes.evaluate((probes) => probes.restore())
    }
  }
)

test(
  'detects remote revisions during Zookeeper work or unsaved edits and applies them when safe',
  { tag: '@web' },
  async ({ context, page }, testInfo) => {
    await mockClientErrorReports(context)
    const remote = await mockCloudStorage(context)
    await setup(context, page, testInfo)
    await page.goto(
      `/file/${encodeURIComponent(`/__zoo_cloud__/${projectId}/main.kcl`)}`
    )
    await page.locator('.cm-content').first().waitFor({ state: 'visible' })
    const promptState = await page.evaluateHandle(
      () => window.zookeeperPromptRunningSignal
    )
    await promptState.evaluate((state) => {
      state.value = true
    })
    remote.project.files['main.kcl'] =
      '@settings(kclVersion = 3.0)\n// remote while busy\n'
    remote.project.revision = 'remote-busy'
    const initialDownloads = remote.reads.downloads
    const initialMetadata = remote.reads.metadata
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect
      .poll(() => remote.reads.metadata)
      .toBeGreaterThan(initialMetadata)
    expect(remote.reads.downloads).toBe(initialDownloads)
    await expect(page.locator('.cm-content').first()).not.toContainText(
      'remote while busy'
    )
    await promptState.evaluate((state) => {
      state.value = false
    })
    await expect(page.locator('.cm-content').first()).toContainText(
      'remote while busy'
    )

    await page.evaluate(() =>
      window.app.singletons.kclManager.updateCodeEditor(
        '@settings(kclVersion = 3.0)\n// unsaved local edits\n',
        {
          shouldExecute: false,
          shouldWriteToDisk: false,
          shouldResetCamera: false,
        }
      )
    )
    remote.project.files['main.kcl'] =
      '@settings(kclVersion = 3.0)\n// competing remote edits\n'
    remote.project.revision = 'remote-dirty'
    const before = { ...remote.reads }
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect
      .poll(() => remote.reads.metadata)
      .toBeGreaterThan(before.metadata)
    expect(remote.reads.downloads).toBe(before.downloads)
    await expect(page.locator('.cm-content').first()).toContainText(
      'unsaved local edits'
    )
  }
)

for (const kind of ['file', 'directory']) {
  test(
    `deletes a cloud ${kind} using the parent revision without a local archive`,
    { tag: '@web' },
    async ({ context, page }, testInfo) => {
      await mockClientErrorReports(context)
      const remote = await mockCloudStorage(context)
      remote.project.files['parts/handle.kcl'] =
        '@settings(kclVersion = 3.0)\n// handle\n'
      await setup(context, page, testInfo)
      const root = `/__zoo_cloud__/${projectId}`
      await page.goto(`/file/${encodeURIComponent(`${root}/main.kcl`)}`)
      await waitForAppLoad(page)
      await page.locator('.cm-content').first().waitFor({ state: 'visible' })
      await openLayoutPanes(page, DefaultLayoutPaneID.Files)
      const parts = page.getByRole('treeitem', { name: 'parts', exact: true })
      await parts.click()
      const handle = page.getByRole('treeitem', {
        name: 'handle.kcl',
        exact: true,
      })
      // Exercise navigation when deleting the executing file or its parent folder.
      await handle.click()
      await expect(page).toHaveURL(/handle\.kcl/)
      const history = await page.evaluateHandle(() => {
        const manager = window.app.singletons.kclManager
        const original = manager.addGlobalHistoryEvent.bind(manager)
        let recorded = 0
        manager.addGlobalHistoryEvent = (...args) => {
          recorded += 1
          return original(...args)
        }
        return {
          count: () => recorded,
          restore: () => {
            manager.addGlobalHistoryEvent = original
          },
        }
      })
      const target = kind === 'file' ? handle : parts
      try {
        await target.click({ button: 'right' })
        await page.getByTestId('context-menu-delete').click()
        await page.getByTestId('delete-confirmation').click()
        await expect(target).not.toBeVisible()
        await expect(page).toHaveURL(/main\.kcl/)
        await expect.poll(() => remote.deletions.length).toBe(1)
        expect(remote.deletions[0].paths.toSorted()).toEqual(
          (kind === 'file'
            ? ['parts/handle.kcl']
            : ['parts/handle.kcl', 'parts/note.md']
          ).toSorted()
        )
        expect(remote.uploads).toContain(remote.deletions[0].parentRevision)
        expect(remote.project.files['main.kcl']).toBe(
          '@settings(kclVersion = 3.0)\n'
        )
        expect(await history.evaluate((h) => h.count())).toBe(1)
        expect(
          await page.evaluate(async () => {
            const storage = await navigator.storage.getDirectory()
            try {
              const userData = await storage.getDirectoryHandle('userData')
              const archive = await userData.getDirectoryHandle('archive')
              await archive.getDirectoryHandle('__zoo_cloud__')
              return true
            } catch (error) {
              if (
                error instanceof DOMException &&
                error.name === 'NotFoundError'
              )
                return false
              throw error
            }
          })
        ).toBe(false)
        await page.reload({ waitUntil: 'domcontentloaded' })
        await page.locator('.cm-content').first().waitFor({ state: 'visible' })
        await expect
          .poll(() =>
            page.evaluate(
              (path) => window.app.fileOperations.exists(path),
              `${root}/${kind === 'file' ? 'parts/handle.kcl' : 'parts'}`
            )
          )
          .toBe(false)
      } finally {
        // The page may have reloaded, replacing the captured manager.
        await history.evaluate((h) => h.restore()).catch(() => {})
      }
    }
  )
}

test(
  'keeps local deletion undo in memory without creating an archive',
  { tag: '@web' },
  async ({ context, page }, testInfo) => {
    await mockClientErrorReports(context)
    await mockCloudStorage(context)
    await setup(context, page, testInfo)
    await page.goto('/home')
    await waitForAppLoad(page)
    const root = await page.evaluate(async () => {
      const fs = window.fsZds
      const root = fs.join(
        window.app.projectLibraries.projectDirectoryPath,
        'local-delete'
      )
      await fs.mkdir(root, { recursive: true })
      await fs.writeFile(
        fs.join(root, 'main.kcl'),
        new TextEncoder().encode('@settings(kclVersion = 3.0)\n')
      )
      await fs.writeFile(
        fs.join(root, 'note.md'),
        new TextEncoder().encode('local backup contents')
      )
      return root
    })
    await page.goto(`/file/${encodeURIComponent(`${root}/main.kcl`)}`)
    await page.locator('.cm-content').first().waitFor({ state: 'visible' })
    await openLayoutPanes(page, DefaultLayoutPaneID.Files)
    const note = page.getByRole('treeitem', { name: 'note.md', exact: true })
    const historyBefore = await page.evaluate(
      () => window.app.singletons.kclManager.globalHistoryView.undoDepth
    )
    await note.click({ button: 'right' })
    await page.getByTestId('context-menu-delete').click()
    await page.getByTestId('delete-confirmation').click()
    await expect(note).not.toBeVisible()
    expect(
      await page.evaluate(
        (root) =>
          window.app.fileOperations.exists(
            window.fsZds.join('/userData/archive', root, 'note.md')
          ),
        root
      )
    ).toBe(false)
    expect(
      await page.evaluate(
        () => window.app.singletons.kclManager.globalHistoryView.undoDepth
      )
    ).toBe(historyBefore + 1)
    await page
      .getByRole('button', { name: 'arrow turn left', exact: true })
      .click()
    await expect(note).toBeVisible()
    expect(
      await page.evaluate(
        (root) =>
          window.fsZds.readFile(window.fsZds.join(root, 'note.md'), 'utf8'),
        root
      )
    ).toBe('local backup contents')
    await page
      .getByRole('button', { name: 'arrow turn right', exact: true })
      .click()
    await expect(note).not.toBeVisible()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await waitForAppLoad(page)
    await expect(page.locator('.cm-content').first()).toBeVisible()
    await expect
      .poll(() =>
        page.evaluate(
          () => window.app.singletons.kclManager.globalHistoryView.undoDepth
        )
      )
      .toBe(0)
    expect(
      await page.evaluate(
        (root) =>
          window.app.fileOperations.exists(window.fsZds.join(root, 'note.md')),
        root
      )
    ).toBe(false)
  }
)

test(
  'opens, saves, and reloads cloud files without modifying a historical disk mirror',
  { tag: '@web' },
  async ({ context, page }, testInfo) => {
    test.setTimeout(180_000)
    await mockClientErrorReports(context)
    const remote = await mockCloudStorage(context)
    await setup(context, page, testInfo)
    let thumbnailAuthenticated = false
    page.on('response', (response) => {
      if (
        response.url().endsWith(`/user/projects/${projectId}/thumbnail`) &&
        response.status() === 200
      )
        thumbnailAuthenticated = Boolean(
          response.request().headers().authorization
        )
    })
    await page.goto('/home')
    await expect(page.getByTestId('home-header')).toBeVisible({
      timeout: 30_000,
    })
    await expect(
      page
        .getByRole('region', { name: 'Cloud Libraries' })
        .getByRole('button', { name: 'Create cloud library' })
    ).toBeVisible()
    await page
      .getByRole('link', { name: 'Open Personal Cloud library', exact: true })
      .click()
    await expect(
      page.getByRole('button', { name: 'Create cloud library' })
    ).toHaveCount(0)
    await page.evaluate(async (id) => {
      const root = '/documents/legacy-cloud-mirror'
      await window.fsZds.mkdir(root, { recursive: true })
      await window.fsZds.writeFile(
        `${root}/main.kcl`,
        new TextEncoder().encode('unsynced legacy edit')
      )
      await window.fsZds.writeFile(
        `${root}/project.toml`,
        new TextEncoder().encode(
          `title = "Legacy mirror"\n[cloud."dev.zoo.dev"]\nproject_id = "${id}"\n`
        )
      )
    }, projectId)
    await expect.poll(() => thumbnailAuthenticated).toBe(true)
    const image = page
      .getByTestId('project-link')
      .filter({ has: page.getByText('Cloud memory model', { exact: true }) })
      .locator('img')
    await expect(image).toBeVisible()
    await expect(image).toHaveJSProperty('naturalWidth', 1)
    await page
      .getByTestId('project-link')
      .filter({ has: page.getByText('Cloud memory model', { exact: true }) })
      .click()
    await page.locator('.cm-content').first().waitFor({ state: 'visible' })
    await expect(page).toHaveURL(/__zoo_cloud__.*main\.kcl/)
    const root = `/__zoo_cloud__/${projectId}`
    await page.evaluate(async (root) => {
      await window.app.fileOperations.writeFile(
        `${root}/parts/note.md`,
        'saved cloud edit'
      )
    }, root)
    expect(remote.project.files['parts/note.md']).toBe('saved cloud edit')
    expect(remote.uploads).toContain('1')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page).toHaveURL(/__zoo_cloud__.*main\.kcl/)
    await page.locator('.cm-content').first().waitFor({ state: 'visible' })
    await expect
      .poll(
        () =>
          page.evaluate(async (root) => {
            const path = `${root}/parts/note.md`
            if (!(await window.app.fileOperations.exists(path))) return null
            return new TextDecoder().decode(
              await window.app.fileOperations.readFile(path)
            )
          }, root),
        { timeout: 30_000 }
      )
      .toBe('saved cloud edit')
    expect(
      await page.evaluate(async () =>
        new TextDecoder().decode(
          await window.fsZds.readFile('/documents/legacy-cloud-mirror/main.kcl')
        )
      )
    ).toBe('unsynced legacy edit')
    expect(
      await page.evaluate(async (root) => {
        try {
          await window.fsZds.stat(root)
          return true
        } catch {
          return false
        }
      }, root)
    ).toBe(false)
  }
)

test(
  'combines cloud editor saves with thumbnails and flushes idle thumbnails',
  { tag: '@web' },
  async ({ context, page }, testInfo) => {
    await mockClientErrorReports(context)
    const remote = await mockCloudStorage(context)
    await setup(context, page, testInfo)
    await page.goto('/home')
    await page
      .getByTestId('project-link')
      .filter({ has: page.getByText('Cloud memory model', { exact: true }) })
      .click()
    await expect(page).toHaveURL(/__zoo_cloud__.*main\.kcl/)
    await expect
      .poll(() => page.evaluate(() => window.app.fileOperations.pending()))
      .toBe(0)
    await installPausedClock(page)
    await expect
      .poll(() => page.evaluate(() => window.app.fileOperations.pending()))
      .toBe(0)
    const uploadsBeforeEditing = remote.uploads.length
    const edit = async (comment: string) =>
      page.evaluate((comment) => {
        window.app.singletons.kclManager.updateCodeEditor(
          `@settings(kclVersion = 3.0)\n// ${comment}\n`,
          {
            shouldExecute: false,
            shouldWriteToDisk: true,
            shouldResetCamera: false,
          }
        )
      }, comment)
    await edit('first')
    await page.evaluate(async () => {
      await window.app.projectSession.writeThumbnail(
        window.app.project!.path,
        new TextEncoder().encode('first thumbnail')
      )
    })
    await page.clock.runFor(1_000)
    expect(remote.uploads).toHaveLength(uploadsBeforeEditing)
    await edit('latest')
    await page.clock.runFor(1_499)
    expect(remote.uploads).toHaveLength(uploadsBeforeEditing)
    await page.clock.runFor(1)
    await expect
      .poll(() => remote.project.files['main.kcl'])
      .toContain('// latest')
    await page.clock.runFor(3_000)
    await expect
      .poll(() => page.evaluate(() => window.app.fileOperations.pending()))
      .toBe(0)
    expect(remote.uploads).toHaveLength(uploadsBeforeEditing + 1)
    expect(remote.project.files['thumbnail.png']).toBe('first thumbnail')
    await page.evaluate(async () => {
      await window.app.projectSession.writeThumbnail(
        window.app.project!.path,
        new TextEncoder().encode('idle thumbnail')
      )
    })
    await page.clock.runFor(2_999)
    expect(remote.uploads).toHaveLength(uploadsBeforeEditing + 1)
    await page.clock.runFor(1)
    await expect
      .poll(() => remote.project.files['thumbnail.png'])
      .toBe('idle thumbnail')
    expect(remote.uploads).toHaveLength(uploadsBeforeEditing + 2)
    expect(remote.project.files['.gitignore']).toBeUndefined()
  }
)

test(
  'switches files without waiting for cloud acknowledgement or modeling',
  { tag: '@web' },
  async ({ context, page }, testInfo) => {
    await mockClientErrorReports(context)
    const remote = await mockCloudStorage(context)
    remote.project.files['other.kcl'] =
      '@settings(kclVersion = 3.0)\n// target buffer\n'
    await setup(context, page, testInfo)
    await page.goto('/home')
    await page
      .getByTestId('project-link')
      .filter({ has: page.getByText('Cloud memory model', { exact: true }) })
      .click()
    await page.locator('.cm-content').first().waitFor({ state: 'visible' })
    await expect(page).toHaveURL(/main\.kcl/)
    await openLayoutPanes(
      page,
      ...[DefaultLayoutPaneID.Code, DefaultLayoutPaneID.Files]
    )
    const originalProject = await page.evaluateHandle(() => window.app.project)
    const releaseBuffer = await holdFileRead(page, 'other.kcl')
    const save = Promise.withResolvers<undefined>()
    let blockedSave = false
    await context.route('**/user/projects/**', async (route) => {
      if (route.request().method() === 'PUT' && !blockedSave) {
        blockedSave = true
        await save.promise
      }
      await route.fallback()
    })
    const releaseModeling = await holdModelingOpen(page)
    try {
      await page.evaluate(() =>
        window.app.singletons.kclManager.updateCodeEditor(
          '@settings(kclVersion = 3.0)\n// outgoing edit\n',
          {
            shouldExecute: false,
            shouldWriteToDisk: true,
            shouldResetCamera: false,
          }
        )
      )
      await page
        .getByRole('treeitem', { name: 'other.kcl', exact: true })
        .click()
      await expect(
        page.getByRole('status', { name: 'Loading file' })
      ).toBeVisible()
      await expect(
        page.locator('#code-mirror-override').locator('..')
      ).toHaveAttribute('inert', '')
      await releaseBuffer.evaluate((release) => release())
      await expect(page.locator('.cm-content').first()).toContainText(
        '// target buffer',
        { timeout: 1_500 }
      )
      await expect(
        page.getByRole('status', { name: 'Loading file' })
      ).toBeHidden()
      expect(
        await originalProject.evaluate(
          (project) => window.app.project === project
        )
      ).toBe(true)
      await expect.poll(() => blockedSave).toBe(true)
      await page.evaluate(() =>
        window.app.singletons.kclManager.updateCodeEditor(
          '@settings(kclVersion = 3.0)\n// target buffer edited\n',
          {
            shouldExecute: false,
            shouldWriteToDisk: false,
            shouldSyncRust: true,
          }
        )
      )
      await page
        .getByRole('treeitem', { name: 'main.kcl', exact: true })
        .click()
      await expect(page.locator('.cm-content').first()).toContainText(
        '// outgoing edit',
        { timeout: 1_500 }
      )
    } finally {
      await releaseBuffer.evaluate((release) => release())
      save.resolve(undefined)
      expect(await releaseModeling.evaluate((release) => release())).toBe(0)
    }
    await expect
      .poll(() => remote.project.files['main.kcl'])
      .toContain('// outgoing edit')
    expect(remote.project.files['other.kcl']).toContain('// target buffer')
  }
)

test(
  'cloud MCP updates refresh authoritative files without uploading them',
  { tag: ['@web', '@zookeeper'] },
  async ({ context, page }, testInfo) => {
    test.setTimeout(180_000)
    await mockClientErrorReports(context)
    const remote = await mockCloudStorage(context)
    let connected = false
    let send: (message: object) => void = () => {
      throw new Error('Zookeeper socket has not connected')
    }
    await page.routeWebSocket('**/ws/ml/copilot**', (socket) => {
      send = (message) => socket.send(JSON.stringify(message))
      socket.onMessage((message) => {
        const request =
          typeof message === 'string' ? JSON.parse(message) : decode(message)
        if (
          request &&
          typeof request === 'object' &&
          'type' in request &&
          request.type === 'list_modes'
        ) {
          connected = true
          send({
            conversation_id: {
              conversation_id: '12902000-0000-4000-8000-000000000092',
            },
          })
        }
        if (
          request &&
          typeof request === 'object' &&
          'type' in request &&
          request.type === 'ping'
        )
          send({ pong: {} })
      })
    })
    await setup(context, page, testInfo)
    await page.goto('/home')
    await page
      .getByTestId('project-link')
      .filter({ has: page.getByText('Cloud memory model', { exact: true }) })
      .click()
    await expect(page).toHaveURL(/__zoo_cloud__.*main\.kcl/)
    await expect.poll(() => connected, { timeout: 30_000 }).toBe(true)
    await expect
      .poll(() => page.evaluate(() => window.app.fileOperations.pending()))
      .toBe(0)
    const initialUploads = remote.uploads.length
    // A save temporarily unwatches the editor; refresh must still apply its source.
    await page.evaluate(() => window.app.singletons.kclManager.unwatch())
    remote.project.files['main.kcl'] =
      '@settings(kclVersion = 3.0)\nwidth = 42\n'
    remote.project.files['new/data.bin'] = 'binary import'
    delete remote.project.files['parts/note.md']
    remote.project.revision = String(Number(remote.project.revision) + 1)
    send({
      tool_output: {
        result: {
          type: 'project_write_file',
          call_id: 'cloud-write-1',
          project_id: `cloud:${projectId}`,
          ok: true,
          output: cloudProjectResponse(remote.project),
        },
      },
    })
    await expect
      .poll(() => readEditorCode(page), {
        timeout: 30_000,
      })
      .toContain('width = 42')
    const root = `/__zoo_cloud__/${projectId}`
    await expect
      .poll(() =>
        page.evaluate(
          async (root) => ({
            added: await window.app.fileOperations.exists(
              `${root}/new/data.bin`
            ),
            deleted: await window.app.fileOperations.exists(
              `${root}/parts/note.md`
            ),
            id: window.app.project?.projectIORefSignal.value.cloudProjectId,
          }),
          root
        )
      )
      .toEqual({ added: true, deleted: false, id: projectId })
    expect(remote.uploads).toHaveLength(initialUploads)
    expect(remote.downloadRequests.at(-1)).toEqual({
      revision: remote.project.revision,
      paths: ['main.kcl', 'new/data.bin'],
      selected: true,
    })
    const downloadsBeforeDeletion = remote.downloads.length
    delete remote.project.files['main.kcl']
    remote.project.revision = String(Number(remote.project.revision) + 1)
    send({
      tool_output: {
        result: {
          type: 'project_rm',
          call_id: 'cloud-remove-1',
          project_id: `cloud:${projectId}`,
          ok: true,
          output: cloudProjectResponse(remote.project),
        },
      },
    })
    await expect
      .poll(() => page.evaluate(() => window.app.project?.files.length))
      .toBe(0)
    expect(
      await page.evaluate(
        async (root) => window.app.fileOperations.exists(`${root}/main.kcl`),
        root
      )
    ).toBe(false)
    expect(remote.downloads).toHaveLength(downloadsBeforeDeletion)
    expect(remote.uploads).toHaveLength(initialUploads)
  }
)

test(
  'ZooKeeper locks editing across file navigation until the turn ends',
  { tag: ['@web', '@browsers', '@zookeeper'] },
  async ({ context, page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 960 })
    await mockClientErrorReports(context)
    const remote = await mockCloudStorage(context)
    remote.project.files['part.kcl'] =
      '@settings(kclVersion = 3.0)\ncolor = "#ff00ff"\n'
    let finish: () => void = () => {
      throw new Error('No prompt received')
    }
    await page.routeWebSocket('**/ws/ml/copilot**', (socket) => {
      socket.onMessage((message) => {
        const request =
          typeof message === 'string' ? JSON.parse(message) : decode(message)
        if (request.type === 'list_modes') {
          socket.send(
            JSON.stringify({
              conversation_id: {
                conversation_id: '12902000-0000-4000-8000-000000000092',
              },
            })
          )
        }
        if (request.type === 'ping') socket.send('{"pong":{}}')
        if (request.type === 'user')
          finish = () =>
            socket.send('{"end_of_stream":{"whole_response":"Done"}}')
      })
    })
    await setup(context, page, testInfo, [], { reload: false })
    await page.goto(
      '/file/' + encodeURIComponent(`/__zoo_cloud__/${projectId}/main.kcl`)
    )
    await expect(page.getByTestId('stream')).toBeVisible({ timeout: 30000 })
    await openLayoutPanes(
      page,
      DefaultLayoutPaneID.Zookeeper,
      DefaultLayoutPaneID.Files
    )
    await page
      .getByTestId('ml-ephant-conversation-input')
      .fill('Describe this project')
    const part = page.getByRole('treeitem', { name: 'part.kcl', exact: true })
    await part.click({ button: 'right' })
    await page.getByTestId('context-menu-rename').click()
    const rename = page.getByTestId('file-rename-field')
    await rename.fill('renamed.kcl')
    // Submit without blurring the rename field, which would commit it first.
    await page
      .getByTestId('ml-ephant-conversation-input-button')
      .dispatchEvent('click')
    const banner = page
      .getByRole('status')
      .filter({ hasText: 'View-only while Zookeeper is working' })
    await expect(banner).toBeVisible()
    await rename.press('Enter')
    await expect(rename).toBeHidden()
    await expect(page.getByRole('treeitem').first()).toHaveAttribute(
      'aria-disabled',
      'false'
    )
    expect(remote.project.files).toHaveProperty(['part.kcl'])
    const main = page.getByRole('treeitem', { name: 'main.kcl', exact: true })
    await main.click()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/part\.kcl/)
    await expect(banner).toBeVisible()
    await openLayoutPanes(page, DefaultLayoutPaneID.Code)
    const picker = page.locator('.cm-content input[type=color]').first()
    await expect(picker).toBeDisabled()
    await expect(
      page.locator('.cm-content:has(input[type=color])')
    ).toHaveAttribute('contenteditable', 'false')
    await expect(page.getByTestId('units-menu')).toBeDisabled()
    await expect(page.getByTestId('export-pane-button')).toBeDisabled()
    await expect(page.locator('#tooltip-export')).toContainText(
      'View-only while Zookeeper is working'
    )
    await openLayoutPanes(page, DefaultLayoutPaneID.FeatureTree)
    const featureTree = page.locator('#operations-list-pane')
    await expect(
      featureTree.getByTestId('debug-panel').locator('..')
    ).toHaveAttribute('inert', '')
    await featureTree
      .getByRole('button', { name: 'Close', exact: true })
      .click()
    await expect(featureTree).toBeHidden()
    await expect(banner).toBeVisible()
    await banner.click()
    await page.keyboard.press('ControlOrMeta+k')
    const commandSearch = page.getByTestId('cmd-bar-search')
    await commandSearch.fill('Top view')
    const topView = page.getByRole('option', { name: /Top view/ })
    await expect(topView).toBeVisible()
    await topView.click()
    await expect(commandSearch).toBeHidden()

    await page.keyboard.press('ControlOrMeta+k')
    await commandSearch.fill('Switch Environments')
    const switchEnvironments = page.getByRole('option', {
      name: /Switch Environments/,
    })
    await expect(switchEnvironments).toHaveCount(0)
    finish()
    await expect(banner).toBeHidden()
    await expect(picker).toBeEnabled()
    await expect(page.getByTestId('units-menu')).toBeEnabled()
    await expect(switchEnvironments).toBeVisible()
    await page.keyboard.press('Escape')
    await page
      .getByTestId('ml-ephant-conversation-input')
      .fill('Describe the parts')
    await main.click({ button: 'right' })
    await page.getByTestId('context-menu-delete').click()
    const confirmDelete = page.getByTestId('delete-confirmation')
    await expect(confirmDelete).toBeVisible()
    await page
      .getByTestId('ml-ephant-conversation-input-button')
      .dispatchEvent('click')
    await expect(
      page
        .getByRole('status', { includeHidden: true })
        .filter({ hasText: 'View-only while Zookeeper is working' })
    ).toBeVisible()
    await confirmDelete.click()
    await expect(confirmDelete).toBeHidden()
    await expect(main).toHaveAttribute('aria-disabled', 'false')
    expect(remote.project.files).toHaveProperty(['main.kcl'])
    finish()
    await expect(banner).toBeHidden()
  }
)
