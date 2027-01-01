import {
  chatProjectTabAction,
  openPane,
  paneRegion,
} from '@e2e/playwright/lib/paneSupport'
import { applyTestSceneMode } from '@e2e/playwright/fixtures/fixtureSetup'
import { HomePageFixture } from '@e2e/playwright/fixtures/homePageFixture'
import {
  expectActiveFile,
  projectHistoryButtons,
  readEditorCode,
  holdFileRead,
  holdModelingOpen,
} from '@e2e/playwright/lib/editorTestUtils'
import {
  expectWorkspaceVisit,
  installPausedClock,
  pauseAppClock,
  openLayoutPanes,
} from '@e2e/playwright/lib/appTestUtils'
import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'
import { setZookeeperConversationInProjectTomlContents } from '@src/lib/projectTomlMetadata'
import { expect, test } from '@e2e/playwright/base-test'
import {
  mockClientErrorReports,
  setup,
  waitForAppLoad,
} from '@e2e/playwright/lib/appSetup'
import {
  mockCloudStorage,
  mockProjectEvents,
} from '@e2e/playwright/lib/cloudStorageFixture'
import { matchNativeWebSocketCloseBehavior } from '@e2e/playwright/lib/webSocketClose'
import {
  CLOUD_ENVIRONMENT,
  cloudProjectResponse,
  projectToml,
  zipProject,
} from '@e2e/playwright/lib/cloudProjectTestUtils'
import type { ConversationResultsPage } from '@kittycad/lib'
import type { BrowserContext, Page, TestInfo } from '@playwright/test'

const librariesUrl = '/home?workspace=home.library'
const projectId = '12902000-0000-4000-8000-000000000091'
const isProjectUrl = (url: URL) => url.pathname === `/project/${projectId}`
const otherProjectId = '12902000-0000-4000-8000-000000000093'

async function mockSavedCloudChat(
  context: BrowserContext,
  page: Page,
  modeling: 'mock' | 'live'
) {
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
  const otherProject = {
    id: otherProjectId,
    title,
    revision: '1',
    files: {
      'main.kcl': '@settings(kclVersion = 3.0)\n',
      'project.toml': settings,
    },
  }
  await mockCloudStorage(context, {
    // File units stay disabled until the modeling scene is ready.
    mockModeling: modeling === 'mock',
    additionalProjects: [otherProject],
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
  return otherProject
}

test.describe(
  'Project libraries and chats',
  { tag: ['@web', '@zookeeper'] },
  () => {
    const activeProject = (page: Page, name = 'Cloud memory model') =>
      page
        .getByRole('navigation', { name: 'Workspace tabs' })
        .getByRole('link', { name, exact: true })
    const savedChat = (page: Page) =>
      page
        .getByRole('region', { name: 'Chats', exact: true })
        .getByRole('button', { name: /Add relief holes.*Gear rack/ })

    async function openProject(
      context: BrowserContext,
      page: Page,
      testInfo: TestInfo,
      modeling: 'mock' | 'live'
    ) {
      const otherProject = await mockSavedCloudChat(context, page, modeling)
      await setup(context, page, testInfo, [], {
        reload: false,
        useDefaultWorkspace: true,
      })
      if (modeling === 'live') {
        await page.goto('/home')
        await waitForAppLoad(page)
        await applyTestSceneMode(page)
      }
      await page.goto(`/project/${projectId}`)
      await expectSavedChat(page)
      return otherProject
    }

    async function expectSavedChat(page: Page) {
      await expect(activeProject(page)).toHaveAttribute(
        'aria-current',
        'page',
        { timeout: 45_000 }
      )
      await openPane(page, 'recent-chats')
      await expect(savedChat(page)).toBeVisible({ timeout: 15_000 })
      await openPane(page, 'libraries')
      const cards = page
        .getByRole('region', { name: 'Libraries', exact: true })
        .getByRole('listitem')
        .filter({ has: page.getByTestId('project-link') })
      await expect(cards.getByRole('link', { name: /Gear rack/ })).toBeVisible()
      const current = cards.locator('a[aria-current="page"]')
      await expect(current).toHaveAccessibleName(/Cloud memory model/)
      await expect(current.getByText('Current', { exact: true })).toBeVisible()
      await expect(cards.getByRole('textbox')).toHaveCount(0)
      await expect(
        cards.getByRole('button', { name: / for Gear rack$/ })
      ).toHaveCount(0)
    }

    test('The Chats Area shows another project’s saved chat when opening a project URL and after reload', async ({
      context,
      page,
    }, testInfo) => {
      await openProject(context, page, testInfo, 'mock')
      await page.reload()
      await expectSavedChat(page)
    })

    test('A grouped chat can open its project in another Design tab', async ({
      context,
      page,
    }, testInfo) => {
      await openProject(context, page, testInfo, 'mock')
      await page.getByRole('button', { name: 'By project' }).click()
      const open = await chatProjectTabAction(savedChat(page))
      await expect(open).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(open).toBeHidden()
      await expect(activeProject(page)).toHaveAttribute('aria-current', 'page')
      await (await chatProjectTabAction(savedChat(page))).click()
      await expect(activeProject(page, 'Gear rack / main.kcl')).toHaveAttribute(
        'aria-current',
        'page'
      )
      await expect(activeProject(page)).toBeVisible()
    })

    test('Chats keeps the selected view when opening another project', async ({
      context,
      page,
    }, testInfo) => {
      await openProject(context, page, testInfo, 'mock')
      const chats = page.getByRole('region', { name: 'Chats', exact: true })
      const recent = chats.getByRole('button', { name: 'Recent', exact: true })
      const grouped = chats.getByRole('button', { name: 'By project' })
      await expect(recent).toHaveAttribute('aria-pressed', 'true')
      await grouped.click()
      await savedChat(page).click()
      await expect(activeProject(page, 'Gear rack')).toHaveAttribute(
        'aria-current',
        'page'
      )
      await expect(grouped).toHaveAttribute('aria-pressed', 'true')
      await recent.click()
      await page.goBack()
      await expect(activeProject(page)).toHaveAttribute('aria-current', 'page')
      await expect(recent).toHaveAttribute('aria-pressed', 'true')
    })

    test('File units can be selected in a narrow Modeling Area beside the composer', async ({
      context,
      page,
    }, testInfo) => {
      await openProject(context, page, testInfo, 'live')
      await page.setViewportSize({ width: 1000, height: 450 })
      const composer = page.getByRole('textbox', { name: 'Ask Zookeeper' })
      await expect(composer).toBeVisible()
      const footer = page.locator('footer[aria-label="Modeling view status"]')
      const units = footer.getByRole('button', { name: 'File units' })
      await units.click()
      const confirmation = page.getByText('Updated per-file units to ft.')
      await expect(confirmation).toBeHidden()
      await Promise.all([
        expect(confirmation).toBeVisible(),
        footer.getByRole('button', { name: 'Feet', exact: true }).click(),
      ])
      await expect(composer).toBeVisible()
      await expect(units).toContainText('ft')
    })

    test('restores another project’s saved chat when its settings request fails after reload', async ({
      context,
      page,
    }, testInfo) => {
      const otherProject = await openProject(context, page, testInfo, 'mock')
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
        // The initial visit cached the chat for revision 1.
        otherProject.revision = '2'
        await page.reload()
        await expect(activeProject(page)).toHaveAttribute(
          'aria-current',
          'page'
        )
        await openPane(page, 'recent-chats')
        await expect.poll(() => settingsReadStarted).toBe(true)
        await expect(savedChat(page)).toBeHidden()
        // Polling can refresh the catalog and hide a failure to retry the read.
        await pauseAppClock(page)
        const retry = page.waitForResponse(
          (response) =>
            response.url().includes(otherProjectId) &&
            response.url().includes('/download') &&
            response.ok()
        )
        releaseSettingsFailure.resolve(undefined)
        await (await retry).finished()
        await page.clock.resume()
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
    await page.goto(librariesUrl)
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

const aquariumUrl = `/project/${projectId}?version=aquarium`
const publishedCode = '@settings(kclVersion = 3.0)\nwidth = 42\n'

async function mockPublication(
  context: BrowserContext,
  username: string,
  files: Record<string, string>
) {
  const project = `**/projects/public/${projectId}`
  const json = { id: projectId, title: 'Published plate', owner: { username } }
  await context.route(project, (route) => route.fulfill({ json }))
  await context.route(`${project}/download**`, async (route) =>
    route.fulfill({
      contentType: 'application/zip',
      body: await zipProject(files),
    })
  )
}

async function expectCode(page: Page, width: number, editable: boolean) {
  await openPane(page, 'code')
  await expect.poll(() => readEditorCode(page)).toContain(`width = ${width}`)
  const editor = page.locator('.cm-content').first()
  await expect(editor).toHaveAttribute('contenteditable', String(editable))
}

test(
  'copies the viewed Aquarium publication only on request',
  { tag: ['@web', '@default-workspace'] },
  async ({ context, page }, testInfo) => {
    await mockClientErrorReports(context)
    const remote = await mockCloudStorage(context, { startEmpty: true })
    const files = {
      // With no configured default, the publication opens the first KCL file in the ZIP.
      'parts/plate.kcl': publishedCode,
      'a.kcl': '@settings(kclVersion = 3.0)\n',
      '.zoo/thumbnail.png': 'cached',
    }
    await mockPublication(context, remote.user.username, files)
    await setup(context, page, testInfo, [], { reload: false })
    await page.goto(`/?project-id=${projectId}&ask-open-desktop=true`)
    const copy = page
      .getByRole('region', { name: 'Workspace status' })
      .getByRole('button', { name: 'Create an editable copy' })
    await expect(copy).toBeVisible({ timeout: 30_000 })
    const file = 'file=parts%2Fplate.kcl'
    await expect(page).toHaveURL(`${aquariumUrl}&${file}`)
    await expectCode(page, 42, false)
    expect(remote.creates).toEqual([])
    expect(remote.downloads).toEqual([])
    files['parts/plate.kcl'] = publishedCode.replace('42', '55')
    await copy.click()
    await expect.poll(() => remote.creates).toHaveLength(1)
    const [created] = remote.creates
    expect(created.title).toBe('Published plate')
    expect(created.files['parts/plate.kcl']).toBe(publishedCode)
    expect(created.files['.zoo/thumbnail.png']).toBeUndefined()
    await expect(page).toHaveURL(`/project/${created.id}?${file}`)
    await expectCode(page, 42, true)
    expect(remote.uploads).toEqual([])
    await page.goto(aquariumUrl)
    await expectCode(page, 55, false)
  }
)

test(
  'an Aquarium link lets anyone with edit access open the working copy',
  { tag: ['@web'] },
  async ({ context, page }, testInfo) => {
    await mockClientErrorReports(context)
    const remote = await mockCloudStorage(context)
    remote.project.files['main.kcl'] = publishedCode
    const editable = {
      ...cloudProjectResponse(remote.project),
      access: { can_edit: true },
    }
    await context.route(
      (url) => url.pathname === '/user/projects',
      (route) => route.fulfill({ json: { items: [editable], next_page: null } })
    )
    await mockPublication(context, 'maker', { 'main.kcl': publishedCode })
    await setup(context, page, testInfo, [], { reload: false })
    await page.goto(aquariumUrl)
    const draft = page.getByRole('button', { name: 'Open working copy' })
    await expect(draft).toBeVisible({ timeout: 30_000 })
    await expectCode(page, 42, false)
    expect(
      remote.downloadRequests.flatMap((request) => request.paths)
    ).not.toContain('main.kcl')

    remote.project.revision = '2'
    remote.project.files['main.kcl'] = publishedCode.replace('42', '55')
    await draft.click()
    await expect(page).toHaveURL(
      (url) => isProjectUrl(url) && !url.searchParams.has('version')
    )
    await expectCode(page, 55, true)
    expect(remote.creates).toEqual([])
    expect(remote.uploads).toEqual([])
  }
)

async function mockReadOnlyCloudProject(context: BrowserContext) {
  await mockClientErrorReports(context)
  const remote = await mockCloudStorage(context)
  remote.project.files['project.toml'] =
    'default_file = "main.kcl"\n[settings.modeling]\nbase_unit = "cm"\n'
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
  return remote
}

test(
  'compact Libraries shows view-only access beside the title and keeps the preview clear',
  { tag: ['@web', '@browsers'] },
  async ({ context, page }, testInfo) => {
    await mockReadOnlyCloudProject(context)
    await setup(context, page, testInfo, [], {
      reload: false,
    })
    await page.goto('/home?workspace=design')
    await waitForAppLoad(page)
    await expectWorkspaceVisit(page, 'design')
    await openPane(page, 'libraries')
    const library = page.getByRole('region', { name: 'Libraries', exact: true })
    const link = library.getByTestId('project-link')
    const badge = link
      .getByTestId('project-title')
      .getByTestId('project-status-badge')
    await expect(badge).toBeVisible({ timeout: 15_000 })
    await expect(badge).toContainText('View-only')
    await expect(link.getByTestId('project-status-badge')).toHaveCount(1)
    await expect(link).toHaveAccessibleDescription(/view-only access/)
    await badge.hover()
    await expect(
      link.getByTestId('project-title').getByText(/You have view-only access/)
    ).toBeVisible()
  }
)

test(
  'opens a read-only cloud project without initializing project metadata',
  { tag: ['@web', '@browsers', '@zookeeper'] },
  async ({ context, page }, testInfo) => {
    const remote = await mockReadOnlyCloudProject(context)
    let zookeeperConnections = 0
    await page.routeWebSocket('**/ws/ml/copilot**', () => {
      zookeeperConnections += 1
    })
    const originalFiles = { ...remote.project.files }
    await setup(context, page, testInfo)
    await page.goto(librariesUrl)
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
        .getByRole('region', { name: 'Workspace status' })
        .getByRole('button', { name: 'Create an editable copy' })
    ).toBeVisible()

    await openLayoutPanes(page, DefaultLayoutPaneID.Zookeeper)
    const zookeeper = paneRegion(page, 'ttc')
    const notice = zookeeper.getByRole('status')
    await expect(notice.getByText('This project is view-only')).toBeVisible()
    await expect(zookeeper.getByRole('alert')).toHaveCount(0)
    await expect(
      zookeeper.getByTestId('ml-ephant-conversation-input')
    ).toBeHidden()
    await page.keyboard.press('ControlOrMeta+k')
    await expect(page.getByTestId('command-bar-wrapper')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('command-bar-wrapper')).toBeHidden()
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
      await page.goto(librariesUrl)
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
        await page.goto(librariesUrl)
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
    // Playwright can relay a late frame when returning to the library.
    await page.addInitScript(matchNativeWebSocketCloseBehavior, {
      incomingOnly: true,
    })
    await page.goto(librariesUrl)
    await waitForAppLoad(page)
    const refresh = page.getByRole('button', { name: 'Refresh projects' })
    await expect(refresh).toHaveAttribute('aria-busy', 'false')
    await expect(
      page.getByText('Cloud memory model', { exact: true })
    ).toBeVisible()
    await page.clock.install()
    await pauseAppClock(page)
    remote.project.title = 'Changed elsewhere'
    await new HomePageFixture(page).setSortBy('name-desc')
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
  'a binary file requested in a new tab leaves the current code visible',
  { tag: '@web' },
  async ({ context, page }, testInfo) => {
    const { project } = await mockCloudStorage(context)
    project.files['part.stl'] = Buffer.from([0, 1, 2])
    await setup(context, page, testInfo, [], { reload: false })
    await page.goto(`/project/${project.id}`)
    await openLayoutPanes(page, DefaultLayoutPaneID.Files)
    const code = paneRegion(page, 'code').getByRole('textbox')
    await expect(code).toContainText('kclVersion')
    const file = page.getByRole('treeitem', { name: 'part.stl', exact: true })
    await file.click({ button: 'right' })
    await page.getByText('Open in new Tab', { exact: true }).click()
    await expect(page.getByText(/"part\.stl" in a new tab/)).toBeVisible()
    await expect(code).toContainText('kclVersion')

    await file.click()
    await expect(
      page.getByText('This file is binary or is not UTF-8 text.', {
        exact: true,
      })
    ).toBeVisible()
  }
)

test(
  'picks up missed edits and deletions on return without checking while idle',
  { tag: '@web' },
  async ({ context, page }, testInfo) => {
    await mockClientErrorReports(context)
    const remote = await mockCloudStorage(context)
    await setup(context, page, testInfo)
    await page.goto(`/project/${projectId}`)
    await waitForAppLoad(page)
    await page.locator('.cm-content').first().waitFor({ state: 'visible' })
    await openLayoutPanes(page, DefaultLayoutPaneID.Files)
    await installPausedClock(page)
    const initialReads = { ...remote.reads }
    await page.clock.runFor(8_000)
    expect(remote.reads.metadata).toBe(initialReads.metadata)
    expect(remote.reads.downloads).toBe(initialReads.downloads)

    remote.project.files['main.kcl'] =
      '@settings(kclVersion = 3.0)\n// edited from another client\n'
    remote.project.files['new.kcl'] =
      '@settings(kclVersion = 3.0)\n// new remote file\n'
    remote.project.revision = 'remote-edit'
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
    expect(remote.reads.metadata).toBe(metadataAfterChange)

    await page.getByRole('treeitem', { name: 'new.kcl', exact: true }).click()
    await expectActiveFile(page, 'new.kcl')
    delete remote.project.files['new.kcl']
    remote.project.revision = 'remote-delete'
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.clock.runFor(1)
    await expectActiveFile(page, 'main.kcl')
    await expect(
      page.getByRole('treeitem', { name: 'new.kcl', exact: true })
    ).not.toBeVisible()

    await page.getByRole('treeitem', { name: 'parts', exact: true }).click()
    await page.getByRole('treeitem', { name: 'note.md', exact: true }).click()
    await expect(paneRegion(page, 'code').getByRole('textbox')).toContainText(
      'original'
    )
    remote.project.files['parts/note.md'] = 'text changed on another client'
    remote.project.revision = 'remote-text'
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.clock.runFor(1)
    await expect(paneRegion(page, 'code').getByRole('textbox')).toContainText(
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
    const notifyChange = await mockProjectEvents(page)
    remote.project.files['dependency.kcl'] = '@settings(kclVersion = 3.0)\n'
    await setup(context, page, testInfo)
    await page.goto(`/project/${projectId}`)
    await page.locator('.cm-content').first().waitFor({ state: 'visible' })
    const release = await page
      .getByTestId('native-file-menu')
      .evaluateHandle((element) => {
        const files = element.playwrightProject!.session.files
        const read = files.readBytes
        const gate = Promise.withResolvers<undefined>()
        files.readBytes = async (path) => {
          if (path === 'dependency.kcl') await gate.promise
          return read(path)
        }
        return () => {
          files.readBytes = read
          gate.resolve(undefined)
        }
      })
    try {
      remote.project.files['main.kcl'] =
        '@settings(kclVersion = 3.0)\n// first external save\n'
      remote.project.revision = 'save-1'
      const firstDownload = remote.reads.downloads + 1
      await notifyChange(projectId)
      await expect.poll(() => remote.reads.downloads).toBe(firstDownload)
      for (let save = 2; save <= 3; save++) {
        remote.project.files['main.kcl'] =
          `@settings(kclVersion = 3.0)\n// external save ${save}\n`
        remote.project.revision = `save-${save}`
        await notifyChange(projectId)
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
  'checks once when the tab becomes visible and stays idle when the network reconnects',
  { tag: '@web' },
  async ({ context, page }, testInfo) => {
    await page.clock.install()
    await mockClientErrorReports(context)
    await mockCloudStorage(context)
    await setup(context, page, testInfo)
    await page.goto(`/project/${projectId}`)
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
        expect(await probes.evaluate((probes) => probes.count())).toBe(
          state === 'hidden' ? before + 1 : before
        )
      }
    } finally {
      await probes.evaluate((probes) => probes.restore())
    }
  }
)

test(
  'applies cloud saves during a Zookeeper prompt but keeps unsaved local edits',
  { tag: '@web' },
  async ({ context, page }, testInfo) => {
    await mockClientErrorReports(context)
    const remote = await mockCloudStorage(context)
    await setup(context, page, testInfo)
    await page.goto(`/project/${projectId}`)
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
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(page.locator('.cm-content').first()).toContainText(
      'remote while busy'
    )
    expect(remote.downloadRequests.at(-1)?.revision).toBe('remote-busy')
    await promptState.evaluate((state) => {
      state.value = false
    })

    // Keep autosave from turning the local edit into a conflicting write.
    await installPausedClock(page)
    await page.getByTestId('native-file-menu').evaluate((element) => {
      const editor = element.playwrightProject!.editor!
      editor.dispatch({
        changes: {
          from: 0,
          to: editor.state.doc.length,
          insert: '@settings(kclVersion = 3.0)\n// unsaved local edits\n',
        },
      })
    })
    remote.project.files['main.kcl'] =
      '@settings(kclVersion = 3.0)\n// competing remote edits\n'
    remote.project.revision = 'remote-dirty'
    const before = { ...remote.reads }
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.clock.runFor(1)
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
      await page.goto(`/project/${projectId}`)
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
      await expectActiveFile(page, 'parts/handle.kcl')
      const target = kind === 'file' ? handle : parts
      const { undo } = projectHistoryButtons(page)
      await expect(undo).toBeDisabled()
      await target.click({ button: 'right' })
      await page.getByTestId('context-menu-delete').click()
      await page.getByTestId('delete-confirmation').click()
      await expect(target).not.toBeVisible()
      await expectActiveFile(page, 'main.kcl')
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
      await expect(undo).toBeEnabled()
      expect(
        await page.evaluate(async () => {
          const storage = await navigator.storage.getDirectory()
          try {
            const userData = await storage.getDirectoryHandle('userData')
            const archive = await userData.getDirectoryHandle('archive')
            await archive.getDirectoryHandle('__zoo_cloud__')
            return true
          } catch (error) {
            if (error instanceof DOMException && error.name === 'NotFoundError')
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
    await page.goto(`/local/${encodeURIComponent(root)}`)
    await page.locator('.cm-content').first().waitFor({ state: 'visible' })
    await openLayoutPanes(page, DefaultLayoutPaneID.Files)
    const note = page.getByRole('treeitem', { name: 'note.md', exact: true })
    const { undo, redo } = projectHistoryButtons(page)
    await expect(undo).toBeDisabled()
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
    await expect(undo).toBeEnabled()
    await undo.click()
    await expect(note).toBeVisible()
    expect(
      await page.evaluate(
        (root) =>
          window.fsZds.readFile(window.fsZds.join(root, 'note.md'), 'utf8'),
        root
      )
    ).toBe('local backup contents')
    await redo.click()
    await expect(note).not.toBeVisible()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await waitForAppLoad(page)
    await expect(page.locator('.cm-content').first()).toBeVisible()
    await expect(undo).toBeDisabled()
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
    await page.goto(librariesUrl)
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
    await expect(page).toHaveURL(isProjectUrl)
    await expectActiveFile(page, 'main.kcl')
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
    await expect(page).toHaveURL(isProjectUrl)
    await expectActiveFile(page, 'main.kcl')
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
    await page.goto(librariesUrl)
    await page
      .getByTestId('project-link')
      .filter({ has: page.getByText('Cloud memory model', { exact: true }) })
      .click()
    await expect(page).toHaveURL(isProjectUrl)
    await expectActiveFile(page, 'main.kcl')
    await expect
      .poll(() => page.evaluate(() => window.app.fileOperations.pending()))
      .toBe(0)
    await installPausedClock(page)
    await expect
      .poll(() => page.evaluate(() => window.app.fileOperations.pending()))
      .toBe(0)
    const uploadsBeforeEditing = remote.uploads.length
    const edit = async (comment: string) =>
      page.getByTestId('native-file-menu').evaluate((element, comment) => {
        const editor = element.playwrightProject!.editor!
        editor.dispatch({
          changes: {
            from: 0,
            to: editor.state.doc.length,
            insert: `@settings(kclVersion = 3.0)\n// ${comment}\n`,
          },
        })
      }, comment)
    await edit('first')
    await page.getByTestId('native-file-menu').evaluate(async (element) => {
      await window.app.projectSession.writeThumbnail(
        element.playwrightProject!.session.project.peek().contents.path,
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
    await page.getByTestId('native-file-menu').evaluate(async (element) => {
      await window.app.projectSession.writeThumbnail(
        element.playwrightProject!.session.project.peek().contents.path,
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
    const remote = await mockCloudStorage(context, { mockModeling: false })
    remote.project.files['other.kcl'] =
      '@settings(kclVersion = 3.0)\n// target buffer\n'
    await setup(context, page, testInfo)
    await page.goto(librariesUrl)
    await waitForAppLoad(page)
    await applyTestSceneMode(page)
    await page
      .getByTestId('project-link')
      .filter({ has: page.getByText('Cloud memory model', { exact: true }) })
      .click()
    await page.locator('.cm-content').first().waitFor({ state: 'visible' })
    await expectActiveFile(page, 'main.kcl')
    await openLayoutPanes(
      page,
      ...[DefaultLayoutPaneID.Code, DefaultLayoutPaneID.Files]
    )
    const originalProject = await page
      .getByTestId('native-file-menu')
      .evaluateHandle((element) => element.playwrightProject!.session)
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
      await page.getByTestId('native-file-menu').evaluate((element) => {
        const editor = element.playwrightProject!.editor!
        editor.dispatch({
          changes: {
            from: 0,
            to: editor.state.doc.length,
            insert: '@settings(kclVersion = 3.0)\n// outgoing edit\n',
          },
        })
      })
      await page
        .getByRole('treeitem', { name: 'other.kcl', exact: true })
        .click()
      await expect(
        page.getByRole('status', { name: 'Loading file' })
      ).toBeVisible()
      await expect(
        page
          .locator('.cm-content')
          .first()
          .locator('xpath=ancestor::*[@inert][1]')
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
          (session) =>
            document.querySelector('[data-testid="native-file-menu"]')
              ?.playwrightProject?.session === session
        )
      ).toBe(true)
      await expect.poll(() => blockedSave).toBe(true)
      await page.getByTestId('native-file-menu').evaluate((element) => {
        const editor = element.playwrightProject!.editor!
        editor.dispatch({
          changes: {
            from: 0,
            to: editor.state.doc.length,
            insert: '@settings(kclVersion = 3.0)\n// target buffer edited\n',
          },
        })
      })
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
  'cloud project events update the editor and file tree without uploading the changes',
  { tag: ['@web', '@zookeeper'] },
  async ({ context, page }, testInfo) => {
    test.setTimeout(180_000)
    await mockClientErrorReports(context)
    const remote = await mockCloudStorage(context)
    const notifyChange = await mockProjectEvents(page)
    await page.routeWebSocket('**/ws/ml/copilot**', () => {})
    await setup(context, page, testInfo, [], { reload: false })
    await page.goto(`/project/${projectId}?file=main.kcl`)
    await waitForAppLoad(page)
    await expectActiveFile(page, 'main.kcl')
    await expect
      .poll(() => page.evaluate(() => window.app.fileOperations.pending()), {
        timeout: 30_000,
      })
      .toBe(0)
    await installPausedClock(page)
    const initialUploads = remote.uploads.length
    remote.project.files['main.kcl'] =
      '@settings(kclVersion = 3.0)\nwidth = 42\n'
    remote.project.files['new/data.bin'] = 'binary import'
    delete remote.project.files['parts/note.md']
    remote.project.revision = String(Number(remote.project.revision) + 1)
    await notifyChange(projectId)
    await page.clock.runFor(5)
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
            id: document
              .querySelector('[data-testid="native-file-menu"]')
              ?.playwrightProject?.session.project.peek().storage?.projectId,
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
    await notifyChange(projectId)
    await page.clock.runFor(5)
    await expect
      .poll(() =>
        page
          .getByTestId('native-file-menu')
          .evaluate((element) =>
            element
              .playwrightProject!.session.project.peek()
              .contents.children.some((file) => file.name === 'main.kcl')
          )
      )
      .toBe(false)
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
