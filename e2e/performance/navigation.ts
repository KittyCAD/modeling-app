import type {
  Journey,
  NavigationTiming,
} from '@e2e/performance/navigation-report'
import type { Locator, Page, TestInfo } from '@playwright/test'
import { expect } from '@playwright/test'
import type { SceneFixture } from '@e2e/playwright/fixtures/sceneFixture'
import type { HomePageFixture } from '@e2e/playwright/fixtures/homePageFixture'
import { interactions } from '@src/lib/interactionPerformance/definitions'
import { panes } from '@src/lib/interactionPerformance/outcomes'

export const projectName = 'interaction-performance'
export const otherProject = 'second-design'
declare global {
  interface Window {
    projectTiming?: Partial<NavigationTiming> & { interrupted?: boolean }
  }
}

// Serialized by Playwright for both a new document and an existing renderer.
// Sample independent controls from the first frame, even before window.app exists.
function observeProject({
  journey,
  project,
  code,
  files,
  extrude,
}: {
  journey: Journey
  project: string
  code: string
  files: string
  extrude: string
}) {
  const timing: NonNullable<Window['projectTiming']> = { journey }
  window.projectTiming = timing
  const visible = (element: Element | null) =>
    element?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  const start = (origin: number) => {
    const previous = document.querySelector(
      '[data-testid="stream"]'
    )?.playwrightScene
    const previousToolbar = document.querySelector(extrude)
    const interrupted = () => {
      timing.interrupted = true
    }
    if (document.hidden) interrupted()
    document.addEventListener('visibilitychange', interrupted)
    const tick = () => {
      if (timing.interrupted) return
      const elapsed = performance.now() - origin
      const name = document.querySelector(
        '[data-testid="app-header-project-name"]'
      )
      if (name?.textContent?.trim() === project && visible(name)) {
        timing.tabMs ??= elapsed
      }
      if (timing.contentMs === undefined) {
        if (journey === 'open') {
          const editor = document.querySelector<HTMLElement>(code)
          if (
            editor?.isContentEditable &&
            editor.textContent?.trim() &&
            visible(editor)
          )
            timing.contentMs = elapsed
        } else {
          // Both projects have main.kcl. A unique row excludes the outgoing tree.
          const entries = document.querySelectorAll(files)
          if (
            Array.from(entries).some(
              (row) =>
                row.textContent?.includes(project + '.txt') && visible(row)
            )
          )
            timing.contentMs = elapsed
        }
      }
      const toolbar = document.querySelector(extrude)
      if (toolbar !== previousToolbar && visible(toolbar))
        timing.toolbarMs ??= elapsed
      const stream = document.querySelector('[data-testid="stream"]')
      const scene = stream?.playwrightScene
      if (scene && scene !== previous && scene.isConnected()) {
        timing.connectedMs ??= elapsed
        const runtime = scene.runtime
        const src = runtime.sources.peek()?.src
        if (
          src &&
          !runtime.executing.peek() &&
          !runtime.failed.peek() &&
          runtime.state.peek().artifactGraph.size > 0 &&
          scene.sceneInfra?.localRenderer?.isModelSettled
        ) {
          timing.modelMs ??= elapsed
          const run = performance
            .getEntriesByName('zds.kcl.execution', 'measure')
            .find(
              (entry) =>
                entry.startTime >= origin &&
                entry instanceof PerformanceMeasure &&
                entry.detail.src === src &&
                entry.detail.successful
            )
          if (run) {
            timing.executionStartMs = run.startTime - origin
            timing.executionDoneMs = run.startTime + run.duration - origin
          }
        }
      }
      if (
        timing.tabMs !== undefined &&
        timing.contentMs !== undefined &&
        timing.toolbarMs !== undefined &&
        timing.modelMs !== undefined
      ) {
        document.removeEventListener('visibilitychange', interrupted)
        const [start] = performance.getEntriesByName('zds.wasm.start', 'mark')
        const [ready] = performance.getEntriesByName('zds.wasm.ready', 'mark')
        if (start && ready) {
          timing.wasmStartMs = start.startTime - origin
          timing.wasmReadyMs = ready.startTime - origin
        }
        return
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }
  if (journey === 'reload') {
    // Remove the test-only arrangement before the Design workspace loads.
    localStorage.removeItem('zds.workspace.modeling')
    start(0)
  } else {
    document.addEventListener(
      'pointerdown',
      (event) => {
        if (event.isTrusted && event.button === 0) start(event.timeStamp)
      },
      { capture: true, once: true }
    )
  }
}

export async function measureProject(
  page: Page,
  testInfo: TestInfo,
  action:
    | { journey: 'reload' }
    | { journey: 'open' | 'switch'; target: Locator }
) {
  const options = {
    journey: action.journey,
    project: projectName,
    code: `${panes.code.panel} .cm-content`,
    files: `${panes.files.panel} [role="treeitem"][aria-disabled="false"]`,
    extrude: `[data-testid="${interactions.extrudeOpen.testId}"]:not(:disabled)`,
  }
  // ElectronZoo reloads the active project when installing an init script.
  try {
    if (action.journey === 'reload')
      await page.addInitScript(observeProject, options)
    else {
      await page.evaluate(observeProject, options)
      await action.target.click()
    }
    await page.waitForFunction(
      () =>
        window.projectTiming?.interrupted ||
        window.projectTiming?.wasmReadyMs !== undefined,
      undefined,
      { timeout: 40_000 }
    )
    const timing = await page.evaluate(() => window.projectTiming)
    expect(
      timing?.interrupted,
      'Project timing interrupted by a visibility change'
    ).toBeFalsy()
    expect(
      timing?.executionDoneMs,
      'Missing successful destination execution'
    ).toBeDefined()
  } finally {
    const timing = await page.evaluate(() => window.projectTiming)
    await testInfo.attach('project-navigation', {
      body: JSON.stringify(timing ?? null),
      contentType: 'application/json',
    })
  }
}

export async function measureRetainedTab(
  page: Page,
  homePage: HomePageFixture,
  scene: SceneFixture,
  testInfo: TestInfo
) {
  await measureProject(page, testInfo, { journey: 'reload' })
  const tabs = page.getByRole('navigation', { name: 'Workspace tabs' })
  await tabs.getByRole('button', { name: 'New Home tab' }).click()
  await homePage.openProject(otherProject)
  await expect(page.getByTestId('app-header-project-name')).toHaveText(
    otherProject
  )
  await scene.waitForModelReady()
  const retained = tabs.getByRole('link', { name: projectName, exact: true })
  await measureProject(page, testInfo, { journey: 'switch', target: retained })
}
