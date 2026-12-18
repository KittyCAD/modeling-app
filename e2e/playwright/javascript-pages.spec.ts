import { doAndWaitForImageDiff } from '@e2e/playwright/lib/imageAssertions'
import type * as LiveAssembly from '@src/lib/javascriptPages/currentAssembly'
import { expect, test } from '@e2e/playwright/zoo-test'

const launcher =
  '/e2e/fixtures/assembly-instructions/index.html?guide=engine-generated'
const ready = expect.configure({ timeout: 60_000 })

test.describe('JavaScript Page pane', () => {
  test.use({ userFeatures: [] })

  test('opens the selected engine page with working part motion and cutaway @web', async ({
    page,
  }) => {
    await page.goto(launcher + '&ui=page')
    const pane = page.getByRole('region', {
      name: 'JavaScript Page',
      exact: true,
    })
    await ready(
      pane.getByRole('heading', { name: 'Open-frame engine assembly' })
    ).toBeVisible()
    await expect(pane.getByRole('heading', { level: 2 })).toHaveCount(7)
    const first = pane.locator('figure').first()
    const stage = first.getByRole('img', {
      name: /crankcase.kcl, main-bearing.kcl/,
    })
    await stage.scrollIntoViewIfNeeded()
    const canvas = stage.locator('canvas')
    await ready(canvas).toHaveAttribute('data-engine', /webgpu/)
    await ready(stage).toHaveCSS('opacity', '1')
    const progress = first.getByRole('slider', { name: 'Insertion' })
    await progress.press('Home')
    expect(
      await doAndWaitForImageDiff(
        canvas,
        async () => {
          await first.getByRole('button', { name: 'Play', exact: true }).click()
          await expect(progress).toHaveValue('100')
        },
        60
      )
    ).toBe(true)
    const last = pane.locator('figure').last()
    const cut = last.getByRole('checkbox', { name: 'Section view' })
    await cut.scrollIntoViewIfNeeded()
    await expect(cut).toBeChecked()
    const cutaway = last.getByRole('img')
    await ready(cutaway).toHaveCSS('opacity', '1')
    expect(
      await doAndWaitForImageDiff(cutaway.locator('canvas'), () =>
        cut.uncheck()
      )
    ).toBe(true)
  })

  test('uses current engine geometry and rejects changed dependencies or another entry @web', async ({
    page,
  }) => {
    await page.goto(launcher + '&ui=page')
    const pane = page.getByRole('region', {
      name: 'JavaScript Page',
      exact: true,
    })
    await ready(
      pane.getByRole('heading', { name: 'Open-frame engine assembly' })
    ).toBeVisible()
    const evidence = () =>
      page.evaluate(async (modulePath) => {
        const manager = window.app.project?.executingEditor.peek()
        if (!manager || manager.isExecuting) return
        const { currentAssemblyGeometry }: typeof LiveAssembly = await import(
          modulePath
        )
        const signal = new AbortController().signal
        const active = () => window.app.project?.executingEditor.peek()
        const read = (path: string) => window.app.fileOperations.readFile(path)
        const live = await currentAssemblyGeometry(
          active,
          manager.path,
          read,
          signal
        )
        if (!live) return
        const editedImport = await currentAssemblyGeometry(
          active,
          manager.path,
          (path) =>
            path.endsWith('/piston.kcl')
              ? Promise.resolve(new TextEncoder().encode('// changed'))
              : read(path),
          signal
        )
        const other = await currentAssemblyGeometry(
          active,
          window.fsZds.join(window.fsZds.dirname(manager.path), 'piston.kcl'),
          read,
          signal
        )
        return {
          bytes: live.bytes.byteLength > 0,
          owners: new Set(live.owners.values()).size,
          reusedAfterEdit: Boolean(editedImport),
          reusedOther: Boolean(other),
        }
      }, '/src/lib/javascriptPages/currentAssembly.ts')
    await expect.poll(evidence, { timeout: 45_000 }).toEqual({
      bytes: true,
      owners: 7,
      reusedAfterEdit: false,
      reusedOther: false,
    })
    // Keep the guide on the full engine while the modeling viewport opens a different file.
    const projectRoot = await page.evaluate(() => window.app.project!.path)
    await page.goto(
      '/file/' +
        encodeURIComponent(projectRoot + '/piston.kcl') +
        '#page=instructions%2Fengine-generated%2Fassembly.js'
    )
    await ready(
      pane.getByRole('heading', { name: 'Open-frame engine assembly' })
    ).toBeVisible()
    const first = pane.locator('figure').first()
    await first.getByRole('button', { name: 'Play', exact: true }).click()
    await expect(first.getByRole('slider', { name: 'Insertion' })).toHaveValue(
      '100'
    )
    await expect(first.getByRole('alert')).toHaveCount(0)
  })

  test('opts in for the engine project and keeps an ordinary project off @web', async ({
    page,
  }) => {
    const toggle = page.getByRole('switch', { name: 'JavaScript Page' })
    const openOrdinary = async () => {
      await page.goto(
        '/e2e/fixtures/assembly-instructions/index.html?guide=engine&ui=legacy'
      )
      await ready(
        page.getByRole('switch', { name: 'Project Files' })
      ).toBeVisible()
    }
    await openOrdinary()
    await expect(toggle).toHaveCount(0)
    await page.goto(launcher + '&ui=page')
    await ready(toggle).toBeChecked()
    await page.reload()
    await ready(toggle).toBeChecked()
    const projectUrl = new URL(page.url())
    projectUrl.hash = ''
    projectUrl.pathname += '/settings'
    projectUrl.search = '?tab=plugins'
    await page.goto(projectUrl.toString())
    const preference = page.locator(
      'input[name="plugin-toggle-javascriptPages"]'
    )
    await ready(preference).toBeChecked()
    await page.locator('label').filter({ has: preference }).click()
    await ready(preference).not.toBeChecked()
    // Relaunching this demo must preserve an explicit off choice.
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const app = window.app
          const data = await app.fileOperations.readFile(
            window.fsZds.join(app.project!.path, 'project.toml')
          )
          return new TextDecoder().decode(data)
        })
      )
      .not.toContain('javascriptPages = true')
    await page.goto(launcher + '&ui=page')
    await ready(
      page.getByRole('switch', { name: 'Project Files' })
    ).toBeVisible()
    await expect(toggle).toHaveCount(0)
    await openOrdinary()
    await expect(toggle).toHaveCount(0)
  })

  test('imports local JS, switches files, and recovers from a bad script on edit @web', async ({
    page,
  }) => {
    await page.goto(launcher + '&ui=page')
    const pane = page.getByRole('region', {
      name: 'JavaScript Page',
      exact: true,
    })
    const picker = pane.getByRole('combobox', { name: 'JavaScript file' })
    await ready(picker).toBeVisible()
    await page.evaluate(async () => {
      const app = window.app
      const root = app.project!.path
      const documents = {
        'labels.mjs': "export const parts = ['bearing','crankshaft']",
        'bench.js':
          "import {parts} from './labels.mjs'; export default page => { for (const part of parts) page.text('Install ' + part) }",
        'repair.js': 'export default () => { while (true) {} }',
      }
      for (const [name, source] of Object.entries(documents)) {
        await app.fileOperations.writeFile(
          window.fsZds.join(root, name),
          source
        )
      }
      await app.projectSession.refreshProject()
    })
    await picker.selectOption({ label: 'bench.js' })
    await ready(
      pane.getByText('Install crankshaft', { exact: true })
    ).toBeVisible()
    await expect(
      pane.getByText('Install bearing', { exact: true })
    ).toBeVisible()
    await picker.selectOption({ label: 'repair.js' })
    await ready(pane.getByRole('alert')).toContainText(/interrupted|timed out/i)
    const editorSwitch = page.getByRole('switch', { name: 'Code Editor' })
    if ((await editorSwitch.getAttribute('aria-checked')) !== 'true')
      await editorSwitch.click()
    const source = page
      .locator('.cm-content[contenteditable=true]:visible')
      .filter({ hasText: 'while (true)' })
    await source.fill(
      "export default page => page.text('Repaired in the editor')"
    )
    await ready(pane.getByText('Repaired in the editor')).toBeVisible()
    await editorSwitch.click()
    await ready(pane.getByText('Repaired in the editor')).toBeVisible()
    await expect(pane.getByRole('alert')).toHaveCount(0)
  })
})

test.describe('JavaScript Page editor', () => {
  test.use({ userFeatures: ['zds_project_shell_refactor'] })
  test('renders an opened JS file in the project shell @web', async ({
    page,
  }) => {
    await page.goto(launcher)
    await page
      .getByRole('treeitem', { name: 'assembly.js', exact: true })
      .click()
    const area = page.getByRole('region', { name: 'Code', exact: true })
    const picker = area.getByRole('combobox', { name: 'Area type' })
    await picker.focus()
    await picker.press('ArrowDown')
    await picker.fill('JavaScript Page')
    await expect(
      page.getByRole('option', { name: 'JavaScript Page', exact: true })
    ).toBeVisible()
    await picker.press('Enter')

    await ready(
      page.getByRole('heading', { name: 'Open-frame engine assembly' })
    ).toBeVisible()
    await expect(
      page
        .getByRole('region', { name: 'JavaScript page content' })
        .getByRole('heading', { level: 2 })
    ).toHaveCount(7)
  })
})
