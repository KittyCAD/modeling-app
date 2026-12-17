import type { ConsoleMessage, Page } from '@playwright/test'
import {
  presentedEngineFrame,
  waitForExecutedModel,
} from '@e2e/playwright/lib/cache-model'
import { expect, test as zooTest } from '@e2e/playwright/zoo-test'
import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'

const panicMarker =
  'E2E fault injection: intentional Rust/Wasm panic during parse'
interface WasmEvidence {
  pageErrors: Error[]
  panicMessages: string[]
}

async function presentedModel(page: Page) {
  const { image, streamId } = await presentedEngineFrame(page)
  const { width, height, data } = image
  const background = (width + 1) * 4
  let foregroundPixels = 0
  let centerPixels = 0
  let centerForegroundPixels = 0
  for (let y = Math.floor(height / 5); y < height * 0.8; y++)
    for (let x = Math.floor(width / 5); x < width * 0.8; x++) {
      const index = (y * width + x) * 4
      const foreground =
        Math.abs(data[index] - data[background]) +
          Math.abs(data[index + 1] - data[background + 1]) +
          Math.abs(data[index + 2] - data[background + 2]) >=
        80
      if (foreground) foregroundPixels++
      if (
        x >= width * 0.475 &&
        x < width * 0.525 &&
        y >= height * 0.475 &&
        y < height * 0.525
      ) {
        centerPixels++
        if (foreground) centerForegroundPixels++
      }
    }
  return {
    foregroundPixels,
    centerForegroundFraction: centerForegroundPixels / centerPixels,
    streamId,
  }
}

const test = zooTest.extend<{ wasmEvidence: WasmEvidence }>({
  wasmEvidence: [
    async ({ context }, use, testInfo) => {
      const evidence: WasmEvidence = { pageErrors: [], panicMessages: [] }
      const pages = new Set<Page>()
      const onPageError = (error: Error) => evidence.pageErrors.push(error)
      const onConsole = (message: ConsoleMessage) => {
        if (message.text().includes(panicMarker))
          evidence.panicMessages.push(message.text())
      }
      const observePage = (page: Page) => {
        if (pages.has(page)) return
        pages.add(page)
        page.on('pageerror', onPageError)
        page.on('console', onConsole)
      }
      // Observe native errors before the page fixture navigates/initializes.
      context.on('page', observePage)
      context.pages().forEach(observePage)
      try {
        await use(evidence)
      } finally {
        context.off('page', observePage)
        for (const page of pages) {
          page.off('pageerror', onPageError)
          page.off('console', onConsole)
        }
        await testInfo.attach('wasm-runtime-evidence', {
          body: JSON.stringify({
            errors: evidence.pageErrors.map(({ name, message, stack }) => ({
              name,
              message,
              stack,
            })),
            panicMessages: evidence.panicMessages,
          }),
          contentType: 'application/json',
        })
      }
    },
    { auto: true },
  ],
})
test.use({ mockApiRoutes: false })

const dimensionsCode = `@settings(defaultLengthUnit = mm, kclVersion = 3.0)
export height = 5mm
`
const modelCode = `@settings(defaultLengthUnit = mm, kclVersion = 3.0)
import height from "dimensions.kcl"
radiusValue = 10mm
profile = sketch(on = XY) {
  perimeter = circle(start = [var 10mm, var 0mm], center = [var 0mm, var 0mm])
  coincident([perimeter.center, ORIGIN])
  radius(perimeter) == radiusValue
  horizontal([perimeter.center, perimeter.start])
}
body = extrude(region(segments = [profile.perimeter]), length = height)
`

test(
  'normal builds do not expose the Wasm panic hook',
  { tag: ['@desktop', '@web'] },
  async ({ page, wasmEvidence }, testInfo) => {
    test.skip(testInfo.project.metadata.wasmFaultInjection === true)
    await page.waitForFunction(() => window.app?.wasmPromise !== undefined)
    expect(
      await page.evaluate(async () =>
        Reflect.has(await window.app.wasmPromise, 'e2e_panic')
      )
    ).toBe(false)
    expect(wasmEvidence.pageErrors).toEqual([])
  }
)

test.describe('fault-build-only recovery', { tag: '@streamRenderer' }, () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.metadata.wasmFaultInjection !== true)
  })
  test('recovers from a genuine Rust/Wasm panic with the current unsaved project', async ({
    page,
    fs,
    folderSetupFn,
    homePage,
    toolbar,
    editor,
    scene,
    wasmEvidence,
  }, testInfo) => {
    const { pageErrors, panicMessages } = wasmEvidence
    await folderSetupFn(async (directory) => {
      const project = await fs.join(directory, 'wasm-recovery')
      await fs.mkdir(project, { recursive: true })
      await fs.writeFile(
        await fs.join(project, 'main.kcl'),
        new TextEncoder().encode(modelCode)
      )
      await fs.writeFile(
        await fs.join(project, 'dimensions.kcl'),
        new TextEncoder().encode(dimensionsCode)
      )
    })
    await homePage.waitForAuthentication()
    await homePage.projectsLoaded()
    await homePage.openProject('wasm-recovery')
    await scene.settled()
    await waitForExecutedModel(page, modelCode)
    await toolbar.openPane(DefaultLayoutPaneID.Code)
    await scene.moveCameraTo({ x: 45, y: -60, z: 45 }, { x: 0, y: 0, z: 2.5 })
    await expect
      .poll(async () => (await presentedModel(page)).foregroundPixels)
      .toBeGreaterThan(1000)
    const originalForeground = (await presentedModel(page)).foregroundPixels
    const original = await scene.streamWrapper.evaluateHandle(
      async (element, code) => {
        const view = element.playwrightModeling
        const runtime = element.playwrightScene?.runtime
        const editor = view?.executor.editor
        const path = editor?.src.value
        if (!view || !runtime || !editor || !path)
          throw new Error('No active model')
        const module = await view.wasm
        for (const capability of ['Context', 'default', 'initSync']) {
          if (Reflect.has(module, capability))
            throw new Error(`Public Wasm module exposes ${capability}`)
        }
        // Hold only the OPFS write. The real Editor, autosave and executor still
        // see the edit, but recovery cannot get those bytes from disk.
        const acquired = Promise.withResolvers<undefined>()
        const release = Promise.withResolvers<undefined>()
        const saving = navigator.locks.request(`zds-opfs-write:${path}`, () => {
          acquired.resolve(undefined)
          return release.promise
        })
        await acquired.promise
        return {
          editor,
          runtime,
          module,
          path,
          parsed: module.parse_wasm(code),
          release: () => {
            release.resolve(undefined)
            return saving
          },
        }
      },
      modelCode
    )
    try {
      const unsavedCode = `${modelCode}\n// unsaved source survives a real Wasm panic\n`
      await editor.codeContent.fill(unsavedCode)
      await waitForExecutedModel(page, unsavedCode)
      await original.evaluate(async ({ module, path }, unsavedCode) => {
        const disk = await window.fsZds.readFile(path, 'utf8')
        if (disk === unsavedCode)
          throw new Error('The pre-crash edit was already saved, not unsaved')
        const panic: unknown = Reflect.get(module, 'e2e_panic')
        if (typeof panic !== 'function')
          throw new Error(
            'Build the isolated e2e-fault-injection package first'
          )
        // A real uncaught Rust panic in a native browser task reaches the
        // production window error handler. No synthetic ErrorEvent/JS throw.
        requestAnimationFrame(() => panic())
      }, unsavedCode)
      await expect.poll(() => pageErrors.length).toBe(1)
      await expect.poll(() => panicMessages.length).toBeGreaterThan(0)
      await expect
        .poll(
          () =>
            scene.streamWrapper.evaluate(async (element, previous) => {
              const view = element.playwrightModeling
              const runtime = element.playwrightScene?.runtime
              return (
                !!view &&
                !!runtime &&
                view.executor.editor === previous.editor &&
                runtime !== previous.runtime &&
                (await view.wasm) !== previous.module
              )
            }, original),
          { timeout: 30_000 }
        )
        .toBe(true)
      await waitForExecutedModel(page, unsavedCode)
      await expect(editor.codeContent).toContainText(
        '// unsaved source survives a real Wasm panic'
      )
      const restored = await scene.streamWrapper.evaluate(async (element) => {
        const runtime = element.playwrightScene!.runtime
        const editor = element.playwrightModeling!.executor.editor
        const sources = runtime.sources.value!
        const native = await runtime.nativeContextHost.create()
        return {
          path: editor.src.value,
          code: editor.contents.value,
          file: await native.get_file(0, 0),
          imported: new TextDecoder().decode(
            sources.files.get(
              window.fsZds.join(
                window.fsZds.dirname(sources.src),
                'dimensions.kcl'
              )
            )
          ),
          disk: await window.fsZds.readFile(sources.src, 'utf8'),
        }
      })
      expect(restored.path).toBe(await original.evaluate(({ path }) => path))
      expect(restored.code).toBe(unsavedCode)
      expect(restored.file).toMatchObject({ text: unsavedCode })
      expect(restored.imported).toBe(dimensionsCode)
      expect(restored.disk).toBe(modelCode)
      await original.evaluate(({ release }) => release())

      const editedCode = unsavedCode.replace(
        'radiusValue = 10mm',
        'radiusValue = 15mm'
      )
      expect(
        await scene.streamWrapper.evaluate(async (element, code) => {
          const module = await element.playwrightModeling!.wasm
          return module.parse_wasm(code)
        }, modelCode)
      ).toEqual(await original.evaluate(({ parsed }) => parsed))
      await editor.codeContent.fill(editedCode)
      await waitForExecutedModel(page, editedCode)
      await scene.moveCameraTo({ x: 45, y: -60, z: 45 }, { x: 0, y: 0, z: 2.5 })
      await expect
        .poll(async () => (await presentedModel(page)).foregroundPixels, {
          timeout: 15_000,
        })
        .toBeGreaterThan(originalForeground * 1.3)
      expect(pageErrors).toHaveLength(1)
      expect(pageErrors[0].name).toBe('RuntimeError')
      expect(pageErrors[0].message).toContain('unreachable')
      expect(pageErrors[0].stack).toMatch(/wasm-function|\.wasm:/)
      await testInfo.attach('actual-wasm-panic', {
        body: JSON.stringify({
          errors: pageErrors.map(({ name, message, stack }) => ({
            name,
            message,
            stack,
          })),
          panicMessages,
          restored,
        }),
        contentType: 'application/json',
      })
    } finally {
      await original.evaluate(({ release }) => release())
      await original.dispose()
    }
  })
})
