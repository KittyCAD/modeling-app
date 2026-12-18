import type { Fixtures } from '@e2e/playwright/fixtures/fixtureSetup'
import { doAndWaitForImageDiff } from '@e2e/playwright/lib/imageAssertions'
import { expect, test } from '@e2e/playwright/zoo-test'
import { decode } from '@msgpack/msgpack'
import type { Locator, Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'

test.use({
  context: async ({ context }, provide) => {
    let requests = 0
    await context.routeWebSocket('**/ws/ml/copilot**', (socket) => {
      socket.onMessage((message) => {
        const input =
          typeof message === 'string' ? JSON.parse(message) : decode(message)
        if (input.type === 'list_modes')
          socket.send(
            JSON.stringify({
              conversation_id: { conversation_id: randomUUID() },
            })
          )
        else if (input.type === 'ping')
          socket.send(JSON.stringify({ pong: {} }))
        else if (input.type === 'user') requests++
      })
    })
    await provide(context)
    expect(requests).toBe(0)
  },
})

const fixture = 'e2e/fixtures/assembly-instructions/'
const ready = expect.configure({ timeout: 60_000 })
const stepFile = 'instructions/steps/seat-bearing.md'
const entryFile = 'instructions/guide.md'
const index =
  '# Engine guide\n\n[Assembly](../engine.kcl)\n\n1. [Fit the bearing](steps/seat-bearing.md)'
const step = [
  '## Seat the bearing',
  'Slide the **bearing** into the crankcase.',
  '```zoo-scene\n' +
    JSON.stringify({
      parts: ['crankcase.kcl', { part: 'main-bearing.kcl', from: [0, -28, 0] }],
      section: { normal: [1, 0, 0], offset: 0, parts: ['crankcase.kcl'] },
    }) +
    '\n```',
].join('\n\n')

const encode = (source: string) => new TextEncoder().encode(source)

// The demo launcher also installs a JSON guide. Start empty unless the test
// needs existing guides, and seed OPFS directly so the built app works too.
async function seedEngine(fs: Fixtures['fs'], saved = false) {
  const root = '/local-examples/assembly-' + randomUUID()
  const copy = async (directory: string, suffix: string) => {
    await fs.mkdir(root + '/' + directory, { recursive: true })
    for (const name of await readdir(fixture + directory)) {
      if (!name.endsWith(suffix)) continue
      const path = directory + name
      await fs.writeFile(
        root + '/' + path,
        new Uint8Array(await readFile(fixture + path))
      )
    }
  }
  await copy('', '.kcl')
  await fs.writeFile(
    root + '/project.toml',
    encode('title = "Engine"\ndefault_file = "engine.kcl"\n')
  )
  if (saved) {
    await copy('instructions/steps/', '.md')
    await copy('instructions/engine-generated/', '.json')
    await copy('instructions/', '.md')
  }
  return root
}

const area = (page: Page, name: string) =>
  page.getByRole('region', { name, exact: true })
const history = (guide: Locator) =>
  guide.getByRole('combobox', { name: 'Saved assembly guides' })
const refresh = (guide: Locator) =>
  guide.getByRole('button', { name: 'Refresh assembly guides' })

async function showGuide(page: Page, replace: string) {
  const guide = area(page, 'Assembly Guide')
  const picker = area(page, replace).getByRole('combobox', {
    name: 'Area type',
  })
  // Reload may restore the user's selected Area.
  await ready(guide.or(picker).first()).toBeVisible()
  if (await guide.isVisible()) return guide
  await picker.focus()
  await picker.press('ArrowDown')
  await picker.fill('Assembly Guide')
  await expect(
    page.getByRole('option', { name: 'Assembly Guide', exact: true })
  ).toBeVisible()
  await picker.press('Enter')
  await ready(guide).toBeVisible()
  return guide
}

async function openProjectGuide(
  page: Page,
  root: string,
  replace = '3D Viewer'
) {
  await page.goto('/local/' + encodeURIComponent(root) + '?workspace=project')
  return showGuide(page, replace)
}

async function expectViewerOnly(guide: Locator) {
  await expect(guide.getByRole('textbox')).toHaveCount(0)
  await expect(guide.locator('textarea, button[type="submit"]')).toHaveCount(0)
  await expect(
    guide.getByRole('button', {
      name: /generate|new guide|ask zookeeper|send|copy.*prompt/i,
      includeHidden: true,
    })
  ).toHaveCount(0)
}

test(
  'opens a delivered guide, refreshes changed steps and restores them on reload',
  { tag: ['@web', '@browsers', '@localRenderer'] },
  async ({ page, fs }) => {
    test.setTimeout(150_000)
    const root = await seedEngine(fs)
    const pane = await openProjectGuide(page, root)
    await ready(pane.getByText('No assembly guides yet')).toBeVisible()
    await expect(pane.getByRole('status')).toContainText('Zookeeper in chat')
    await expectViewerOnly(pane)
    const update = refresh(pane)
    await fs.mkdir(root + '/instructions/steps', { recursive: true })
    await fs.writeFile(root + '/' + stepFile, encode(step))
    await fs.writeFile(root + '/' + entryFile, encode(index))
    await update.focus()
    await expect(update).toBeFocused()
    await update.press('Enter')
    await ready(
      pane.getByRole('heading', { name: 'Engine guide' })
    ).toBeVisible()
    await expect(history(pane).locator('option')).toHaveCount(1)
    await expectViewerOnly(pane)
    const figure = pane.locator('figure')
    await ready(figure).toBeVisible()
    await figure.getByRole('img').scrollIntoViewIfNeeded()
    await ready(figure.locator('canvas')).toHaveAttribute(
      'data-engine',
      /webgpu/
    )
    await figure.getByRole('button', { name: 'Play', exact: true }).click()
    await ready(figure.getByRole('slider', { name: 'Insertion' })).toHaveValue(
      '100'
    )
    await expect(
      figure.getByRole('slider', { name: 'Section plane offset' })
    ).toBeVisible()
    await expect(pane.locator('strong')).toHaveText('bearing')
    const edited = step.replace(
      'Slide the **bearing** into the crankcase.',
      'Press the bearing home.'
    )
    await fs.writeFile(root + '/' + stepFile, encode(edited))
    await update.click()
    const changed = pane.getByText('Press the bearing home.', { exact: true })
    await ready(changed).toBeVisible()
    await page.reload()
    await showGuide(page, '3D Viewer')
    await ready(changed).toBeVisible()
    await expectViewerOnly(pane)
  }
)

test(
  'keeps refresh in view in a short column shared with other Areas',
  { tag: ['@web', '@browsers'] },
  async ({ page, fs }) => {
    await page.setViewportSize({ width: 820, height: 470 })
    const pane = await openProjectGuide(
      page,
      await seedEngine(fs),
      'Project Files'
    )
    await ready(pane.getByText('No assembly guides yet')).toBeAttached()
    await expect(refresh(pane)).toBeInViewport({ ratio: 1 })
    await expect(pane.locator('img')).toBeHidden()
    await expectViewerOnly(pane)
  }
)

test(
  'scrolls past inline models with the wheel and orbits them by dragging',
  { tag: ['@web', '@browsers', '@localRenderer'] },
  async ({ page, fs }) => {
    const pane = await openProjectGuide(page, await seedEngine(fs, true))
    const stage = pane.getByRole('img', { name: /^3D assembly of/ }).first()
    await ready(stage).toBeVisible()
    await stage.scrollIntoViewIfNeeded()
    const canvas = stage.locator('canvas')
    await ready(canvas).toHaveAttribute('data-engine', /webgpu/)
    await ready(stage).toHaveCSS('opacity', '1')
    expect(
      await doAndWaitForImageDiff(canvas, () =>
        canvas.dragTo(canvas, {
          sourcePosition: { x: 40, y: 70 },
          targetPosition: { x: 110, y: 85 },
        })
      )
    ).toBe(true)
    await canvas.hover()
    const pageTop = () =>
      pane
        .locator('article')
        .evaluate((article) => article.getBoundingClientRect().top)
    const before = await pageTop()
    await page.mouse.wheel(0, 140)
    await expect.poll(pageTop).toBeLessThan(before)
  }
)

test(
  'plays and sections an existing project guide and navigates JSON steps independently in a duplicate',
  { tag: ['@web', '@browsers', '@localRenderer'] },
  async ({ page, fs }) => {
    await page.setViewportSize({ width: 1440, height: 850 })
    const guide = await openProjectGuide(page, await seedEngine(fs, true))
    await expect(page).toHaveURL((url) => !url.searchParams.has('file'))
    await ready(
      guide.getByRole('heading', {
        name: 'Open-frame teaching engine assembly',
      })
    ).toBeVisible()
    const first = guide.locator('figure').first()
    await ready(first).toBeVisible()
    await first.scrollIntoViewIfNeeded()
    await ready(first.locator('canvas')).toHaveAttribute(
      'data-engine',
      /webgpu/
    )
    await first.getByRole('button', { name: 'Play', exact: true }).click()
    await ready(first.getByRole('slider', { name: 'Insertion' })).toHaveValue(
      '100'
    )
    const last = guide.locator('figure').last()
    const offset = last.getByRole('slider', { name: 'Section plane offset' })
    // A short pane can show the controls while the lazy 3D view is offscreen.
    const stage = last.getByRole('img')
    await stage.scrollIntoViewIfNeeded()
    await ready(stage.locator('canvas')).toHaveAttribute(
      'data-engine',
      /webgpu/
    )
    await ready(stage).toHaveCSS('opacity', '1')
    expect(
      await doAndWaitForImageDiff(last.locator('canvas'), () =>
        offset.press('End')
      )
    ).toBe(true)
    const type = guide.getByRole('combobox', { name: 'Area type' })
    await type.focus()
    await type.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Duplicate to right' }).click()
    await expect(guide).toHaveCount(2)
    const insertion = (i: number) =>
      guide.nth(i).getByRole('slider', { name: 'Insertion' }).first()
    await ready(insertion(1)).toHaveValue('25')
    await expect(insertion(0)).toHaveValue('100')
    const copy = guide.nth(1)
    await history(copy).selectOption({ label: 'engine-generated · JSON' })
    const steps = copy.getByRole('combobox', { name: 'Assembly step' })
    await ready(steps).toBeVisible()
    await steps.selectOption('seat-main-bearing.json')
    await expect(
      copy.getByRole('heading', { name: 'Seat the main bearing' })
    ).toBeVisible()
    await expect(copy.getByRole('button', { name: 'Previous' })).toBeDisabled()
    await copy.getByRole('button', { name: 'Next step' }).click()
    await expect(
      copy.getByRole('heading', { name: 'Slide in the crankshaft' })
    ).toBeVisible()
    await expectViewerOnly(copy)
    await expect(insertion(0)).toHaveValue('100')
  }
)

test(
  'reopens multiple project results in Manufacture while Zookeeper stays collapsed',
  { tag: ['@web', '@browsers', '@zookeeper', '@localRenderer'] },
  async ({ page, fs }) => {
    test.setTimeout(150_000)
    const root = await seedEngine(fs)
    await fs.mkdir(root + '/instructions/steps', { recursive: true })
    await fs.writeFile(root + '/' + stepFile, encode(step))
    await fs.writeFile(root + '/' + entryFile, encode(index))
    await page.goto(
      '/local/' +
        encodeURIComponent(root) +
        '?file=engine.kcl&workspace=manufacture-kcl'
    )
    for (const name of [
      'Projects',
      'Project Files',
      'Modeling',
      'Manufacturing',
      'New Manufacturing Job',
    ]) {
      await ready(
        area(page, name).getByRole('combobox', { name: 'Area type' })
      ).toBeVisible()
    }
    const expandChat = page.getByRole('button', {
      name: 'Expand Zookeeper',
      exact: true,
    })
    await ready(expandChat).toBeVisible()
    const guide = await showGuide(page, 'Projects')
    const picker = history(guide)
    const original = 'Guide 1 · Engine guide · 1 step'
    const latest = 'Guide 2 · Bearing guide · 2 steps'
    const scene = guide.locator('figure')
    await ready(scene).toBeVisible()
    await scene.scrollIntoViewIfNeeded()
    await ready(scene.locator('canvas')).toHaveAttribute(
      'data-engine',
      /webgpu/
    )
    await expectViewerOnly(guide)

    // The local receiver writes all numbered steps before publishing the index.
    const folder = root + '/instructions/guide-2/'
    await fs.mkdir(folder + 'steps', { recursive: true })
    await fs.writeFile(
      folder + 'steps/1.md',
      encode(
        '## Fit the pin\n\n| Part | Quantity |\n| --- | --- |\n| Dowel | 2 |'
      )
    )
    await fs.writeFile(folder + 'steps/2.md', encode('## Check the fit'))
    await refresh(guide).click()
    await ready(refresh(guide)).toBeEnabled()
    await ready(picker.locator('option')).toHaveText([original])
    await fs.writeFile(
      folder + 'guide.md',
      encode(
        '# Bearing guide\n\n[Assembly](../../engine.kcl)\n\n1. [Fit](steps/1.md)\n2. [Check](steps/2.md)'
      )
    )
    await refresh(guide).click()
    await ready(
      guide.getByRole('heading', { name: 'Check the fit' })
    ).toBeVisible()
    await expect(guide.getByRole('row', { name: 'Dowel 2' })).toBeVisible()
    await ready(picker.locator('option')).toHaveText([latest, original])
    await picker.selectOption({ label: original })
    await ready(
      guide.getByRole('heading', { name: 'Engine guide' })
    ).toBeVisible()
    await scene.scrollIntoViewIfNeeded()
    await ready(scene.locator('canvas')).toHaveAttribute(
      'data-engine',
      /webgpu/
    )
    await picker.selectOption({ label: latest })
    await ready(
      guide.getByRole('heading', { name: 'Bearing guide' })
    ).toBeVisible()
    await expectViewerOnly(guide)
    await page.reload()
    await showGuide(page, 'Projects')
    await ready(picker.locator('option')).toHaveText([latest, original])
    await ready(
      guide.getByRole('heading', { name: 'Bearing guide' })
    ).toBeVisible()
    await expect(expandChat).toBeVisible()
  }
)
