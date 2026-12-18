import { webSafePathSplit } from '@src/lib/pathUtils'
import type { Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { doAndWaitForImageDiff } from '@e2e/playwright/lib/imageAssertions'
import { expect, test } from '@e2e/playwright/zoo-test'
import type * as ExecutorRegistry from '@src/lib/executors/registry/contract'
import type * as AssemblyModel from '@src/lib/assemblyInstructions/model'
import type { InstructionsResult } from '@src/lib/assemblyInstructions/registry'

test.use({ userFeatures: ['zds_project_shell_refactor'] })

async function selectWorkspace(page: Page, name: string) {
  const picker = page.getByRole('combobox', { name: 'Workspace', exact: true })
  if ((await picker.inputValue()) === name) return
  await picker.click()
  await picker.fill(name)
  await expect(page.getByRole('option', { name, exact: true })).toBeVisible()
  await picker.press('Enter')
  await expect(picker).toHaveAttribute('aria-expanded', 'false')
  await expect(picker).toHaveValue(name)
}

async function openFile(page: Page, path: string) {
  const segments = webSafePathSplit(path)
  const file = segments.pop()!
  for (const name of segments) {
    const folder = page.getByRole('treeitem', { name, exact: true })
    if ((await folder.getAttribute('aria-expanded')) !== 'true')
      await folder.click()
  }
  await page.getByRole('treeitem', { name: file, exact: true }).click()
  await expect(page).toHaveURL((url) => url.searchParams.get('file') === path)
}

test('editing an imported KCL part rebuilds its instruction scene @web', async ({
  page,
}) => {
  await page.goto('/e2e/fixtures/assembly-instructions/index.html')
  const pin = page.getByRole('button', { name: /3.*Pin the piston/ })
  await expect(pin).toBeVisible({ timeout: 60_000 })
  await pin.click()
  // Measure the mesh consumed by the active executor, including unit and axis conversion.
  // Import the same registry and model modules as the development project launcher.
  async function pinLength() {
    return page.evaluate(
      async ({ registryModule, modelModule }) => {
        const {
          executorsService,
          executorCapabilityFacet,
        }: typeof ExecutorRegistry = await import(registryModule)
        const { readAssembly }: typeof AssemblyModel = await import(modelModule)
        const registry = window.app.registry
        const capability = registry
          .get(executorCapabilityFacet)
          .find((c) => c.id === 'assembly-instructions.render')
        const executor = registry
          .required(executorsService)
          .executors.value.find((e) =>
            e.editor.src.value?.endsWith('030-pin-piston.json')
          )
        if (!executor || !capability) {
          return null
        }
        const result = executor.result(capability).peek()
        if (result.error) {
          throw result.error
        }
        if (result.running || result.stale || !result.data) {
          return null
        }
        const { bytes, owners } = result.data as InstructionsResult
        const assembly = await readAssembly(bytes, owners)
        try {
          return {
            count: assembly.parts.size,
            length: assembly.parts.get('wrist-pin.kcl')?.size[1],
          }
        } finally {
          assembly.dispose()
        }
      },
      {
        registryModule: '/src/lib/executors/registry/contract.ts',
        modelModule: '/src/lib/assemblyInstructions/model.ts',
      }
    )
  }
  const mesh = () => expect.poll(pinLength, { timeout: 45_000 })
  await mesh().toEqual({ count: 7, length: 21.5 })
  await openFile(page, 'wrist-pin.kcl')
  await selectWorkspace(page, 'Code')
  const editor = page.locator('.cm-content:visible')
  const original = await editor.innerText()
  expect(original).toContain('pinLength = 21.5mm')
  await editor.fill(original.replace('21.5mm', '25.5mm'))
  await openFile(page, 'instructions/engine/030-pin-piston.json')
  await selectWorkspace(page, 'Assembly Instructions')
  await mesh().toEqual({ count: 7, length: 25.5 })
  await openFile(page, 'wrist-pin.kcl')
  await selectWorkspace(page, 'Code')
  await editor.fill(original)
  await openFile(page, 'instructions/engine/030-pin-piston.json')
  await selectWorkspace(page, 'Assembly Instructions')
  await mesh().toEqual({ count: 7, length: 21.5 })
})

test('editing guide.json and a step changes the rendered sequence, prose and cutaway @web @browsers', async ({
  page,
}) => {
  const expectGuide = expect.configure({ timeout: 45_000 })
  const fixture = 'e2e/fixtures/assembly-instructions/instructions/engine/'
  await page.goto('/e2e/fixtures/assembly-instructions/index.html')
  const navigation = page.getByRole('navigation', { name: 'Assembly steps' })
  await expectGuide(navigation.getByRole('button').first()).toContainText(
    'Seat the main bearing'
  )
  const source = page.locator('.cm-content:visible')
  await selectWorkspace(page, 'Code')
  await expectGuide(source).toContainText('010-seat-bearing.json')
  const manifest = JSON.parse(await readFile(fixture + 'guide.json', 'utf8'))
  manifest.steps.reverse()
  await source.fill(JSON.stringify(manifest, null, 2))
  await selectWorkspace(page, 'Assembly Instructions')
  await expectGuide(navigation.getByRole('button').first()).toContainText(
    'Lower the cylinder'
  )
  await navigation.getByRole('button', { name: /Pin the piston/ }).click()
  const file = '030-pin-piston.json'
  await expectGuide(page).toHaveURL(/file=[^&]*030-pin-piston\.json/)
  const cut = page.getByRole('slider', { name: 'Section plane offset' })
  await expectGuide(cut).toHaveAttribute('value', '-11')
  await selectWorkspace(page, 'Code')
  await expectGuide(source).toContainText('On the bench')
  const step = JSON.parse(await readFile(fixture + file, 'utf8'))
  step.blocks[0].text = 'Align the piston bosses before sliding in the pin.'
  // A rotation-only move isolates the turn channel from translation.
  step.blocks[1].scene.parts[1] = {
    part: 'connecting-rod.kcl',
    turn: [0, 90, 0],
  }
  step.blocks[3].scene.section.offset = -8
  await source.fill(JSON.stringify(step, null, 2))
  await selectWorkspace(page, 'Assembly Instructions')
  await expectGuide(
    page.getByText(step.blocks[0].text, { exact: true })
  ).toBeVisible()
  await expectGuide(
    page.getByRole('img', { name: /3D assembly of/ })
  ).toHaveCount(2)
  await expectGuide(cut).toHaveAttribute('value', '-8')
  const rodScene = page.getByRole('img', {
    name: '3D assembly of piston.kcl, connecting-rod.kcl',
    exact: true,
  })
  await rodScene.scrollIntoViewIfNeeded()
  const rodCanvas = rodScene.locator('canvas')
  await expectGuide(rodScene).toHaveCSS('opacity', '1')
  const rodInsertion = page
    .locator('figure')
    .filter({ has: rodScene })
    .getByRole('slider', { name: 'Insertion' })
  await rodInsertion.press('Home')
  expect(
    await doAndWaitForImageDiff(rodCanvas, () => rodInsertion.press('End'))
  ).toBe(true)
  await page.getByRole('link', { name: 'hollow wrist pin' }).click()
  await expectGuide(source).toContainText('pinLength = 21.5mm')
})

test('local renderer draws insertion playback and the movable piston cutaway @web @browsers', async ({
  page,
}) => {
  await page.goto('/e2e/fixtures/assembly-instructions/index.html')
  const pin = page.getByRole('button', { name: /Pin the piston/ })
  await expect(pin).toBeVisible({ timeout: 60_000 })
  await pin.click()
  const section = page.getByRole('checkbox', { name: 'Section view' })
  const fig = page.locator('figure').filter({ has: section })
  const stage = fig.getByRole('img', { name: /3D assembly of.*wrist-pin/ })
  await stage.scrollIntoViewIfNeeded()
  const canvas = stage.locator('canvas')
  // Three marks canvases created by the WebGPURenderer used by ZDS on both backends.
  await expect(canvas).toHaveAttribute('data-engine', /webgpu/, {
    timeout: 30_000,
  })
  await expect(stage).toHaveCSS('opacity', '1', { timeout: 30_000 })
  const insertion = fig.getByRole('slider', { name: 'Insertion' })
  await insertion.press('Home')
  expect(
    await doAndWaitForImageDiff(
      canvas,
      async () => {
        await fig.getByRole('button', { name: 'Play', exact: true }).click()
        await expect(insertion).toHaveValue('100')
      },
      60
    )
  ).toBe(true)
  expect(await doAndWaitForImageDiff(canvas, () => section.uncheck())).toBe(
    true
  )
  await section.check()
  const offset = fig.getByRole('slider', { name: 'Section plane offset' })
  expect(await doAndWaitForImageDiff(canvas, () => offset.press('End'))).toBe(
    true
  )
  await expect(fig.getByRole('alert')).toHaveCount(0)
})

test('guide faces respond to the modeling viewport edge and shading settings @web', async ({
  page,
}) => {
  await page.goto('/e2e/fixtures/assembly-instructions/index.html')
  const stage = page.getByRole('img', { name: /3D assembly of/ })
  await expect(stage).toHaveCSS('opacity', '1', { timeout: 45_000 })
  const canvas = stage.locator('canvas')
  for (const setting of ['highlightEdges', 'enableSSAO'] as const) {
    const changed = await doAndWaitForImageDiff(canvas, () =>
      page.evaluate((key) => {
        const actor = window.app.settings.actor
        const enabled = actor.getSnapshot().context.modeling[key].current
        actor.send({
          type: `set.modeling.${key}`,
          data: { level: 'user', value: !enabled },
        })
      }, setting)
    )
    expect(changed, setting).toBe(true)
  }
})

test.describe('legacy file view', { tag: '@zookeeper' }, () => {
  test.use({ userFeatures: [] })

  test('read the generated guide alongside Zookeeper and return to the model @web', async ({
    page,
  }) => {
    await page.goto(
      '/e2e/fixtures/assembly-instructions/index.html?guide=engine-generated&ui=legacy'
    )
    const guide = page.getByRole('region', { name: 'Assembly instructions' })
    await expect(guide).toBeVisible({ timeout: 60_000 })
    await expect(page).toHaveURL(/\/file\/.*engine\.kcl#guide=/)
    const chat = page.getByRole('switch', { name: 'Zookeeper' })
    if ((await chat.getAttribute('aria-checked')) !== 'true') await chat.click()
    const draft = page.getByTestId('ml-ephant-conversation-input')
    await expect(draft).toBeEnabled()
    await draft.fill('Explain the crankpin step')
    await guide
      .getByRole('combobox', { name: 'Assembly step' })
      .selectOption('fit-linkage.json')
    const scene = guide
      .getByRole('img', { name: /3D assembly of/ })
      .locator('canvas')
    await expect(scene).toHaveAttribute('data-engine', /webgpu/)
    await guide.getByRole('button', { name: 'Play', exact: true }).click()
    await expect(guide.getByRole('slider', { name: 'Insertion' })).toHaveValue(
      '100'
    )
    await guide
      .getByRole('combobox', { name: 'Assembly step' })
      .selectOption('check-cutaway.json')
    const section = guide.getByRole('checkbox', { name: 'Section view' })
    await expect(section).toBeChecked()
    await expect(scene).toBeVisible()
    expect(await doAndWaitForImageDiff(scene, () => section.uncheck())).toBe(
      true
    )
    await page.getByRole('button', { name: 'Back to model' }).click()
    await expect(guide).toHaveCount(0)
    await page.getByRole('button', { name: 'Assembly instructions' }).click()
    await expect(guide).toBeVisible({ timeout: 45_000 })
    await expect(draft).toHaveValue('Explain the crankpin step')

    const mountedModel = await page
      .getByTestId('stream')
      .evaluateHandle((el) => el)
    const setGuideEnabled = (value: boolean) =>
      page.evaluate(
        (value) =>
          window.app.settings.actor.send({
            type: 'set.plugins.assemblyInstructions',
            data: { level: 'user', value },
            doNotPersist: true,
          } as never),
        value
      )
    await setGuideEnabled(false)
    await expect(guide).toHaveCount(0)
    await expect(page.getByTestId('stream')).toBeVisible()
    await setGuideEnabled(true)
    await expect(guide).toBeVisible({ timeout: 45_000 })
    expect(await mountedModel.evaluate((el) => el.isConnected)).toBe(true)
    await expect(draft).toHaveValue('Explain the crankpin step')
  })
})
