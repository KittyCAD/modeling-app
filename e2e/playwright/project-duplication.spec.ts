import {
  installPausedClock,
  navigateToAppRoute,
  openProjectLibrary,
  selectProjectLibraries,
} from '@e2e/playwright/lib/appTestUtils'
import { expect, test as browserTest } from '@e2e/playwright/base-test'
import { test as appTest } from '@e2e/playwright/zoo-test'
import {
  mockCloudStorage,
  uploadedProject,
} from '@e2e/playwright/lib/cloudStorageFixture'
import { projectToml } from '@e2e/playwright/lib/cloudProjectTestUtils'
import { createProject } from '@e2e/playwright/lib/projectSupport'
import {
  mockClientErrorReports,
  setup,
  waitForAppLoad,
} from '@e2e/playwright/lib/appSetup'
import { getDefaultCloudProjectLibrarySetting } from '@src/lib/projectLibraries'
import { PROJECT_SHELL_FEATURE } from '@src/lib/projectSession/next/feature'
import type { BrowserContext, Page, TestInfo } from '@playwright/test'

const web = process.env.TARGET === 'web'
const test = web ? browserTest : appTest
if (!web) appTest.use({ userFeatures: [PROJECT_SHELL_FEATURE] })

appTest.describe('desktop project opening on the file route', () => {
  appTest.use({ userFeatures: [] })

  appTest(
    'opens a cloud duplicate at its project root when main.kcl is nested',
    { tag: '@desktop' },
    async ({ context, page, fileTree, nativeMenu }) => {
      const remote = await mockCloudStorage(context)
      await page.reload()
      await waitForAppLoad(page)
      // The file route must recognize the cloud copy even when settings only
      // list a directory library.
      expect(
        await page.evaluate(() =>
          window.app.settings
            .get()
            .app.libraries.current.map(({ type }) => type)
        )
      ).toEqual(['directory'])
      await createProject({ name: 'Nested entrypoint', page })
      await expect(page).toHaveURL(/\/file\/.*main\.kcl/)
      await fileTree.openPane()

      const tree = page.getByTestId('file-pane-scroll-container')
      const row = (name: string) =>
        tree.getByRole('treeitem', { name, exact: true })
      const ready = (name: string) =>
        expect(row(name)).toHaveAttribute('aria-disabled', 'false')
      await fileTree.createFolder('Projects')
      await ready('Projects')
      await fileTree.createFolder('docs')
      await ready('docs')
      await row('docs').click({ button: 'right' })
      await page.getByTestId('context-menu-create-file').click()
      const field = page.getByTestId('file-rename-field')
      await field.fill('README.md')
      await field.press('Enter')
      await ready('README.md')
      await row('main.kcl').dragTo(row('Projects'))
      await expect(page).toHaveURL(/Projects%2Fmain\.kcl|Projects%5Cmain\.kcl/i)
      await ready('Projects')
      const source = await page.evaluate(async () => {
        const path = window.app.project?.executingPath
        if (!path) throw new Error('No local entrypoint is open')
        return new TextDecoder().decode(
          await window.app.fileOperations.readFile(path)
        )
      })

      await nativeMenu.click('File.Duplicate project', page)
      await page
        .getByRole('option', { name: 'Personal Cloud', exact: true })
        .click()
      await page.getByTestId('command-bar-submit').click()
      await expect.poll(() => remote.creates.length).toBe(1)
      const copy = remote.creates[0]
      const root = await page.evaluate(
        (id) => window.fsZds.resolve('/__zoo_cloud__', id),
        copy.id
      )
      const entrypoint = await page.evaluate(
        (root) => window.fsZds.join(root, 'Projects', 'main.kcl'),
        root
      )
      const expectOpenCopy = async () => {
        await expect(page).toHaveURL((url) =>
          url.hash.includes(`/file/${encodeURIComponent(entrypoint)}`)
        )
        await expect
          .poll(() =>
            page.evaluate(() => ({
              path: window.app.project?.path,
              file: window.app.project?.executingPath,
              libraryType:
                window.app.project?.projectIORefSignal.value.libraryType,
            }))
          )
          .toEqual({ path: root, file: entrypoint, libraryType: 'cloud' })
        await fileTree.openPane()
        await expect(row('Projects')).toBeVisible()
        await expect(row('docs')).toBeVisible()
        await fileTree.ensureFolderOpen(row('docs'), true)
        await expect(row('README.md')).toBeVisible()
      }
      expect(copy.files['project.toml']).toContain(
        'default_file = "Projects/main.kcl"'
      )
      expect(copy.files['Projects/main.kcl']).toBe(source)
      expect(copy.files['docs/README.md']).toBe('')
      await expectOpenCopy()
      await page.reload()
      await expectOpenCopy()

      const other = await page.evaluate(
        (id) => window.fsZds.resolve('/__zoo_cloud__', id),
        remote.project.id
      )
      await page.getByTestId('app-logo').click()
      await openProjectLibrary(page, 'Personal Cloud')
      await page
        .getByTestId('project-link')
        .filter({ hasText: remote.project.title })
        .click()
      await expect
        .poll(() => page.evaluate(() => window.app.project?.path))
        .toBe(other)
      expect(
        await page.evaluate(async (root) => {
          const fs = window.app.fileOperations
          return Promise.all(
            ['main.kcl', 'docs/main.kcl', 'Projects/project.toml'].map((path) =>
              fs.exists(window.fsZds.join(root, path))
            )
          )
        }, root)
      ).toEqual([false, false, false])
      // Switch projects without reloading to exercise the root redirect with
      // an existing session and a bookmark that uses lowercase escapes.
      await page.evaluate(
        (route) => {
          window.location.hash = route
        },
        `/file/${encodeURIComponent(root).replace(/%[0-9A-F]{2}/g, (escape) => escape.toLowerCase())}`
      )
      await expectOpenCopy()
      await navigateToAppRoute(page, `/file/${encodeURIComponent(entrypoint)}`)
      await expectOpenCopy()
      expect(
        Object.keys(copy.files)
          .filter((path) => /\.(kcl|toml)$/.test(path))
          .sort()
      ).toEqual(['Projects/main.kcl', 'project.toml'])
      expect(copy.files['Projects/main.kcl']).toBe(source)
    }
  )

  appTest(
    'stops opening a cloud project without an entrypoint without creating files',
    { tag: '@desktop' },
    async ({ context, page }) => {
      await mockClientErrorReports(context)
      const remote = await mockCloudStorage(context)
      remote.project.files = { 'docs/README.md': '' }
      const root = await page.evaluate(
        (id) => window.fsZds.resolve('/__zoo_cloud__', id),
        remote.project.id
      )
      const metadataBefore = remote.reads.metadata
      await page.evaluate(
        (route) => {
          window.location.hash = route
        },
        `/file/${encodeURIComponent(root)}`
      )
      await expect(page.getByTestId('unexpected-error-home')).toBeVisible()
      expect(remote.reads.metadata - metadataBefore).toBe(1)
      expect(
        await page.evaluate(async (root) => {
          const files = window.app.fileOperations
          return {
            root: await files.readDirectory(root),
            docs: await files.readDirectory(window.fsZds.join(root, 'docs')),
          }
        }, root)
      ).toEqual({ root: ['docs'], docs: ['README.md'] })
      expect(remote.uploads).toEqual([])
    }
  )

  appTest(
    'opens main.kcl when local discovery creates the requested file',
    { tag: '@desktop' },
    async ({ page }) => {
      const { root, entrypoint } = await page.evaluate(async () => {
        const root = window.fsZds.join(
          window.app.projectLibraries.projectDirectoryPath,
          'empty-local-project'
        )
        await window.fsZds.mkdir(root, { recursive: true })
        return { root, entrypoint: window.fsZds.join(root, 'main.kcl') }
      })
      await page.evaluate(
        (route) => {
          window.location.hash = route
        },
        `/file/${encodeURIComponent(entrypoint)}`
      )
      await expect
        .poll(() =>
          page.evaluate(() => ({
            path: window.app.project?.path,
            file: window.app.project?.executingPath,
          }))
        )
        .toEqual({ path: root, file: entrypoint })
      expect(
        await page.evaluate(
          (path) => window.app.fileOperations.exists(path),
          entrypoint
        )
      ).toBe(true)
    }
  )
})

type Kind = 'local' | 'cloud'
const originalId = '12902000-0000-4000-8000-000000000099'
const originalCode = '@settings(kclVersion = 3.0)\n// original\n'
const editedCode = '@settings(kclVersion = 3.0)\n// edited during duplication\n'
const originalToml = `${projectToml('Original')}\n[settings.meta]\nid = "${originalId}"\n[zookeeper."dev.zoo.dev"]\nconversation_ids = ["previous-conversation"]\n[custom]\nkeep = "yes"\n`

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
  if (web) await setup(context, page, info, [PROJECT_SHELL_FEATURE])
  const navigate = (route: string) => navigateToAppRoute(page, route)
  await navigate('/home')
  await waitForAppLoad(page)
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
    openProject: async (projectPath: string) => {
      const filePath = await page.evaluate(
        (root) => window.fsZds.join(root, 'main.kcl'),
        projectPath
      )
      await navigate(`/file/${encodeURIComponent(filePath)}`)
      await page.locator('.cm-content').first().waitFor({ state: 'visible' })
    },
    destinationDirectory: sameLibrary
      ? localSource.path
      : localDestination.path,
    renameDuplicateRoundTrip: async () => {
      await navigate('/home')
      await waitForAppLoad(page)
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
        await storage.openProject(target)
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
        await page.reload({ waitUntil: 'domcontentloaded' })
        await page.locator('.cm-content').first().waitFor({ state: 'visible' })
        await expect(page.locator('.cm-content').first()).toContainText(
          '// original'
        )
        await storage.renameDuplicateRoundTrip()
        await storage.openProject(storage.root)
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
      await storage.openProject(target)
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
        page
          .getByRole('status')
          .filter({ hasText: 'Failed to execute command: Duplicate project' })
      ).toBeVisible()
      expect(storage.remote.projects).toHaveLength(0)
      expect(await storage.readSource('main.kcl')).toBe(editedCode)
      expect(await storage.readSource('project.toml')).toBe(originalToml)
      await storage.openProject(storage.root)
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
      await storage.openProject(storage.root)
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
      await expect
        .poll(() =>
          page.evaluate((sourceRoot) => {
            const root = window.app.project?.projectIORefSignal.value?.path
            return Boolean(root && root !== sourceRoot)
          }, storage.root)
        )
        .toBe(true)
      const copy = await page.evaluate(async () => {
        const root = window.app.project?.projectIORefSignal.value?.path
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
      })
      expect(copy.root).not.toBe(storage.root)
      expect(copy.note).toBe('nested bytes')
      expect(copy.toml).not.toContain(originalId)
      expect(copy.toml).not.toContain('previous-conversation')
      expect(copy.toml).toContain('keep = "yes"')
      expect(await storage.readSource('main.kcl')).toBe(originalCode)
      expect(await storage.readSource('project.toml')).toBe(originalToml)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(page.locator('.cm-content').first()).toContainText(
        '// original'
      )
    }
  )
}
