import type { ProjectAddress } from '@src/lib/projectSession/address'
import { projectRoute } from '@src/lib/navigation/paths'
import {
  installPausedClock,
  navigateToAppRoute,
  openProjectLibrary,
  reloadApp,
  selectProjectLibraries,
} from '@e2e/playwright/lib/appTestUtils'
import { goToHomePageFromModeling } from '@e2e/playwright/lib/projectSupport'
import { expect, test as browserTest } from '@e2e/playwright/base-test'
import { test as appTest } from '@e2e/playwright/zoo-test'
import { applyTestSceneMode } from '@e2e/playwright/fixtures/fixtureSetup'
import {
  mockCloudStorage,
  uploadedProject,
} from '@e2e/playwright/lib/cloudStorageFixture'
import { matchNativeWebSocketCloseBehavior } from '@e2e/playwright/lib/webSocketClose'
import { projectToml } from '@e2e/playwright/lib/cloudProjectTestUtils'
import {
  mockClientErrorReports,
  setup,
  waitForAppLoad,
} from '@e2e/playwright/lib/appSetup'
import { getDefaultCloudProjectLibrarySetting } from '@src/lib/projectLibraries'
import type { BrowserContext, Page, TestInfo } from '@playwright/test'

const web = process.env.TARGET === 'web'
const test = web ? browserTest : appTest

type Kind = 'local' | 'cloud'
const originalId = '12902000-0000-4000-8000-000000000099'
const originalCode = '@settings(kclVersion = 3.0)\n// original\n'
const editedCode = '@settings(kclVersion = 3.0)\n// edited during duplication\n'
const originalToml = `${projectToml('Original')}\n[settings.meta]\nid = "${originalId}"\n[zookeeper."dev.zoo.dev"]\nconversation_ids = ["previous-conversation"]\n[custom]\nkeep = "yes"\n`

async function attachReloadFailureDiagnostic(
  page: Page,
  info: TestInfo,
  copyRoot: string
) {
  try {
    const currentRoute = new URL(page.url()).hash.slice(1).split('?')[0]
    const expectedRoute = projectRoute({ type: 'local', path: copyRoot })
    const unexpectedError = await page.getByTestId('unexpected-error').isVisible()
    const browserCompatibilityError = await page
      .getByTestId('browser-compatibility-error')
      .isVisible()
    await info.attach('duplicate-reload-diagnostic', {
      body: JSON.stringify({
        routeMatchesCopy: currentRoute === expectedRoute,
        unexpectedError,
        browserCompatibilityError,
      }),
      contentType: 'application/json',
    })
  } catch {
    // Diagnostics must not replace the original assertion failure.
  }
}

async function prepare(
  source: Kind,
  destination: Kind,
  context: BrowserContext,
  page: Page,
  info: TestInfo,
  sameLibrary = false
) {
  await mockClientErrorReports(context)
  const remote = await mockCloudStorage(context, {
    startEmpty: source !== 'cloud',
  })
  remote.project.title = 'Original'
  const sourceFiles = {
    'main.kcl': originalCode,
    'project.toml': originalToml,
    'parts/note.md': 'nested bytes',
  }
  remote.project.files = sourceFiles
  if (web) await setup(context, page, info)
  const navigate = (route: string) => navigateToAppRoute(page, route)
  await navigate('/home?workspace=home.library')
  await waitForAppLoad(page)
  if (web) await applyTestSceneMode(page)
  await expect(page.getByTestId('home-header')).toBeVisible()
  const localSource = {
    type: 'directory' as const,
    title: 'Source',
    path: web
      ? '/documents/duplicate-source'
      : info.outputPath('duplicate-source'),
  }
  const localDestination = {
    type: 'directory' as const,
    title: 'Destination',
    path: web
      ? '/documents/duplicate-destination'
      : info.outputPath('duplicate-destination'),
  }
  const cloud = getDefaultCloudProjectLibrarySetting()
  const sourceLibrary = source === 'local' ? localSource : cloud
  const destinationLibrary = sameLibrary
    ? sourceLibrary
    : destination === 'local'
      ? localDestination
      : cloud
  const root = await page.evaluate(
    ({ source, localPath, id }) =>
      source === 'local'
        ? window.fsZds.join(localPath, 'original')
        : window.fsZds.resolve('/__zoo_cloud__', id),
    { source, localPath: localSource.path, id: remote.project.id }
  )
  await page.evaluate(
    async ({ root, files, source, destinationPath }) => {
      const fs = window.fsZds
      if (source === 'local') {
        await fs.mkdir(`${root}/parts`, { recursive: true })
        for (const [path, contents] of Object.entries(files))
          await fs.writeFile(
            `${root}/${path}`,
            new TextEncoder().encode(contents)
          )
      }
      await fs.mkdir(destinationPath, { recursive: true })
    },
    {
      root,
      files: sourceFiles,
      source,
      destinationPath: localDestination.path,
    }
  )
  await selectProjectLibraries(
    page,
    sameLibrary ? [sourceLibrary] : [sourceLibrary, destinationLibrary]
  )
  await openProjectLibrary(page, sourceLibrary.title)
  const card = page
    .getByTestId('project-link')
    .filter({ has: page.getByText('Original', { exact: true }) })
  await expect(card).toBeVisible()
  const duplicate = async () => {
    await card.click({ button: 'right' })
    await page.getByTestId('project-card-context-duplicate').click()
    await page
      .getByRole('option', { name: destinationLibrary.title, exact: true })
      .click()
    const next = page.getByTestId('command-bar-continue')
    await expect(page.getByText('The original', { exact: false })).toBeVisible()
    await expect(page.getByTestId('header-arg-value')).toHaveText([
      'Original',
      destinationLibrary.title,
    ])
    // Review remains reversible, including when arguments were prepopulated.
    await page.getByRole('button', { name: /Step back/ }).click()
    await expect(next).toBeVisible()
    await expect(page.getByTestId('header-arg-value')).toHaveText([
      'Original',
      destinationLibrary.title,
    ])
    await next.click()
    await expect(page.getByText('The original', { exact: false })).toBeVisible()
    await page.getByTestId('command-bar-submit').click()
  }
  const readSource = async (file: string) =>
    source === 'cloud'
      ? remote.project.files[file]
      : page.evaluate(
          async (path) =>
            new TextDecoder().decode(
              await window.app.fileOperations.readFile(path)
            ),
          `${root}/${file}`
        )
  return {
    remote,
    root,
    duplicate,
    readSource,
    sourceAddress:
      source === 'cloud'
        ? { type: 'cloud' as const, projectId: remote.project.id }
        : { type: 'local' as const, path: root },
    openProject: async (address: ProjectAddress) => {
      await navigate(projectRoute(address))
      await page.locator('.cm-content').first().waitFor({ state: 'visible' })
    },
    destinationDirectory: sameLibrary
      ? localSource.path
      : localDestination.path,
    renameDuplicateRoundTrip: async () => {
      await goToHomePageFromModeling(page)
      await expect(page.getByTestId('home-header')).toBeVisible()
      await openProjectLibrary(page, destinationLibrary.title)
      let title = 'Original'
      for (const nextTitle of ['Renamed duplicate', 'Original']) {
        const duplicatedCard = page.getByTestId('project-link').filter({
          has: page.getByText(title, { exact: true }),
        })
        await expect(duplicatedCard).toHaveCount(1)
        await expect(duplicatedCard).toBeVisible()
        await duplicatedCard.click({ button: 'right' })
        await page.getByTestId('project-card-context-rename').click()
        await page.getByTestId('project-rename-input').fill(nextTitle)
        await page.getByTestId('project-rename-input').press('Enter')
        await expect(page.getByTestId('project-rename-input')).toBeHidden()
        await expect(
          page.getByTestId('project-link').filter({
            has: page.getByText(nextTitle, { exact: true }),
          })
        ).toBeVisible()
        title = nextTitle
      }
    },
  }
}

for (const [source, destination] of [
  ['local', 'local'],
  ['local', 'cloud'],
  ['cloud', 'local'],
] as const) {
  test(
    `duplicates ${source} to ${destination} as an independent project and keeps the source`,
    { tag: ['@web', '@desktop'] },
    async ({ context, page }, info) => {
      const storage = await prepare(source, destination, context, page, info)
      const started = Promise.withResolvers<undefined>()
      const release = Promise.withResolvers<undefined>()
      if (destination === 'cloud')
        await context.route('**/user/projects', async (route) => {
          if (route.request().method() === 'POST') {
            started.resolve(undefined)
            await release.promise
          }
          await route.fallback()
        })
      try {
        await storage.duplicate()
        if (destination === 'cloud') {
          await started.promise
          await installPausedClock(page)
          await page.clock.runFor(7_000)
          await page.evaluate(
            async ({ root, contents }) =>
              window.app.fileOperations.writeFile(`${root}/main.kcl`, contents),
            { root: storage.root, contents: editedCode }
          )
          expect(await storage.readSource('main.kcl')).toBe(editedCode)
          expect(storage.remote.projects).toHaveLength(0)
          release.resolve(undefined)
          await page.clock.resume()
        }
        await expect(page.getByTestId('command-bar-wrapper')).toBeHidden()
        expect(await storage.readSource('main.kcl')).toBe(
          destination === 'cloud' ? editedCode : originalCode
        )
        expect(await storage.readSource('project.toml')).toBe(originalToml)
        expect(await storage.readSource('parts/note.md')).toBe('nested bytes')
        const target = await page.evaluate(
          ({ destination, id, directory }) =>
            destination === 'cloud'
              ? window.fsZds.resolve('/__zoo_cloud__', id)
              : window.fsZds.join(directory, 'original'),
          {
            destination,
            id: storage.remote.creates[0]?.id ?? '',
            directory: storage.destinationDirectory,
          }
        )
        await expect(
          page.getByText(
            `Created a duplicate of "Original" in "${destination === 'cloud' ? 'Personal Cloud' : 'Destination'}".`,
            { exact: true }
          )
        ).toBeVisible()
        await storage.openProject(
          destination === 'cloud'
            ? { type: 'cloud', projectId: storage.remote.creates[0].id }
            : { type: 'local', path: target }
        )
        await expect(page.locator('.cm-content').first()).toContainText(
          '// original'
        )
        const files = await page.evaluate(
          async (root) =>
            Promise.all(
              ['project.toml', 'parts/note.md'].map(async (file) =>
                new TextDecoder().decode(
                  await window.app.fileOperations.readFile(`${root}/${file}`)
                )
              )
            ),
          target
        )
        expect(files[0]).not.toContain(originalId)
        expect(files[0]).not.toContain('previous-conversation')
        expect(files[0]).toContain('keep = "yes"')
        expect(files[1]).toBe('nested bytes')
        if (web && destination === 'cloud') {
          // Playwright can relay a frame after the project socket closes on navigation.
          await page.addInitScript(matchNativeWebSocketCloseBehavior, {
            incomingOnly: true,
          })
        }
        await reloadApp(page)
        await page.locator('.cm-content').first().waitFor({ state: 'visible' })
        await expect(page.locator('.cm-content').first()).toContainText(
          '// original'
        )
        await storage.renameDuplicateRoundTrip()
        await storage.openProject(storage.sourceAddress)
        await expect(page.locator('.cm-content').first()).toContainText(
          destination === 'cloud'
            ? '// edited during duplication'
            : '// original'
        )
      } finally {
        release.resolve(undefined)
      }
    }
  )
}

for (const kind of ['local', 'cloud'] as const) {
  test(
    `duplicates within the same ${kind} library through the destination picker`,
    { tag: ['@web', '@desktop'] },
    async ({ context, page }, info) => {
      const storage = await prepare(kind, kind, context, page, info, true)
      const before =
        kind === 'local'
          ? await page.evaluate(
              (root) => window.app.fileOperations.readDirectory(root),
              storage.destinationDirectory
            )
          : []
      await storage.duplicate()
      await expect(
        page.getByText(
          `Created a duplicate of "Original" in "${kind === 'local' ? 'Source' : 'Personal Cloud'}".`,
          { exact: true }
        )
      ).toBeVisible()
      await expect(page.getByTestId('command-bar-wrapper')).toBeHidden()
      expect(await storage.readSource('main.kcl')).toBe(originalCode)
      expect(await storage.readSource('project.toml')).toBe(originalToml)
      const createdDirectories =
        kind === 'local'
          ? (
              await page.evaluate(
                (root) => window.app.fileOperations.readDirectory(root),
                storage.destinationDirectory
              )
            ).filter((name) => !before.includes(name))
          : []
      if (kind === 'local') expect(createdDirectories).toHaveLength(1)
      const target =
        kind === 'local'
          ? `${storage.destinationDirectory}/${createdDirectories[0]}`
          : `/__zoo_cloud__/${storage.remote.creates[0].id}`
      expect(target).not.toBe(storage.root)
      await storage.openProject(
        kind === 'cloud'
          ? { type: 'cloud', projectId: storage.remote.creates[0].id }
          : { type: 'local', path: target }
      )
      await expect(page.locator('.cm-content').first()).toContainText(
        '// original'
      )
      const toml = await page.evaluate(
        async (root) =>
          new TextDecoder().decode(
            await window.app.fileOperations.readFile(`${root}/project.toml`)
          ),
        target
      )
      expect(toml).not.toContain(originalId)
      expect(toml).not.toContain('previous-conversation')
      expect(toml).toContain('keep = "yes"')
    }
  )
}

test(
  'a failed seven-second cloud duplication preserves the source and its later edits',
  { tag: ['@web', '@desktop'] },
  async ({ context, page }, info) => {
    const storage = await prepare('local', 'cloud', context, page, info)
    const started = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    await context.route('**/user/projects', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      expect((await uploadedProject(route)).files['main.kcl']).toBe(
        originalCode
      )
      started.resolve(undefined)
      await release.promise
      await route.fulfill({
        status: 503,
        json: { message: 'Destination unavailable' },
      })
    })
    try {
      await storage.duplicate()
      await started.promise
      await installPausedClock(page)
      await page.clock.runFor(7_000)
      await page.evaluate(
        async ({ root, contents }) =>
          window.app.fileOperations.writeFile(`${root}/main.kcl`, contents),
        { root: storage.root, contents: editedCode }
      )
      release.resolve(undefined)
      await page.clock.resume()
      await expect(
        page.getByRole('status').filter({ hasText: 'Destination unavailable' })
      ).toBeVisible()
      expect(storage.remote.projects).toHaveLength(0)
      expect(await storage.readSource('main.kcl')).toBe(editedCode)
      expect(await storage.readSource('project.toml')).toBe(originalToml)
      await storage.openProject(storage.sourceAddress)
      await expect(page.locator('.cm-content').first()).toContainText(
        '// edited during duplication'
      )
    } finally {
      release.resolve(undefined)
    }
  }
)

for (const [source, destination] of [
  ['cloud', 'cloud'],
  ['cloud', 'local'],
  ['local', 'local'],
] as const) {
  appTest(
    `duplicates ${source} to ${destination} through the native File menu`,
    { tag: ['@desktop'] },
    async ({ context, page, nativeMenu }, info) => {
      const storage = await prepare(
        source,
        destination,
        context,
        page,
        info,
        source === destination
      )
      await storage.openProject(storage.sourceAddress)
      await expect(page.getByTestId('native-file-menu')).toHaveAttribute(
        'data-native-file-menu',
        'true'
      )
      await page.waitForFunction(() => {
        const context = window.app.commands.actor.getSnapshot().context
        const command = context.commands.find(
          (command) =>
            command.groupId === 'projects' &&
            command.name === 'Duplicate project'
        )
        const argument = command?.args?.project
        if (!argument || !('options' in argument)) return false
        const options =
          typeof argument.options === 'function'
            ? argument.options(context)
            : argument.options
        return options.some((option) => option.isCurrent)
      })
      await nativeMenu.click('File.Duplicate project', page)
      await expect(page.getByTestId('command-bar-wrapper')).toBeVisible()
      const projectOption = page.getByRole('option', {
        name: 'Original',
        exact: true,
      })
      const libraryTitle =
        destination === 'cloud'
          ? 'Personal Cloud'
          : source === 'local'
            ? 'Source'
            : 'Destination'
      const libraryOption = page.getByRole('option', {
        name: libraryTitle,
        exact: true,
      })
      await expect(projectOption.or(libraryOption)).toBeVisible()
      if (source === 'local' && (await projectOption.isVisible()))
        await projectOption.click()
      await libraryOption.click()
      await expect(page.getByTestId('header-arg-value')).toHaveText([
        'Original',
        libraryTitle,
      ])
      await page.getByTestId('command-bar-submit').click()
      await expect(page.getByTestId('command-bar-wrapper')).toBeHidden()
      await expect(page.locator('.cm-content').first()).toContainText(
        '// original'
      )
      const project = page.getByTestId('project-sidebar-toggle')
      await expect(project).toHaveAttribute('title', /.+/)
      await expect(project).not.toHaveAttribute('title', storage.root)
      const copy = await page.evaluate(
        async (root) => {
          if (!root) throw new Error('No duplicated project is open')
          const read = async (path: string) =>
            new TextDecoder().decode(
              await window.app.fileOperations.readFile(
                window.fsZds.join(root, path)
              )
            )
          return {
            root,
            toml: await read('project.toml'),
            note: await read('parts/note.md'),
          }
        },
        await project.getAttribute('title')
      )
      expect(copy.root).not.toBe(storage.root)
      expect(copy.note).toBe('nested bytes')
      expect(copy.toml).not.toContain(originalId)
      expect(copy.toml).not.toContain('previous-conversation')
      expect(copy.toml).toContain('keep = "yes"')
      expect(await storage.readSource('main.kcl')).toBe(originalCode)
      expect(await storage.readSource('project.toml')).toBe(originalToml)
      await reloadApp(page)
      try {
        await expect(page.locator('.cm-content').first()).toContainText(
          '// original'
        )
      } catch (error) {
        if (destination === 'local')
          await attachReloadFailureDiagnostic(page, info, copy.root)
        throw error
      }
    }
  )
}
