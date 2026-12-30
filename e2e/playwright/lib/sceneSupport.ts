import type { playwrightModel } from '@src/lib/kcl/machine/behavior'
import type { ModelingViewRuntime } from '@src/lib/kcl/registry/contract'
import type { KclSceneResource } from '@src/lib/kcl/scene/open'
import type { SceneFixture } from '@e2e/playwright/fixtures/sceneFixture'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'
import type { EngineCommand } from '@src/lang/std/artifactGraph'

declare module '@src/lib/kcl/modeling/behavior' {
  interface ModelingBehaviorPresentation {
    readonly playwrightRefreshSource?: () => Promise<void>
    readonly playwrightModel?: ReturnType<typeof playwrightModel>
  }
}

declare global {
  interface Element {
    readonly playwrightScene?: KclSceneResource
    readonly playwrightModeling?: ModelingViewRuntime
  }
}

// lee: This needs to be replaced by scene.settled() eventually.
export async function waitForPageLoad(page: Page) {
  await expect(page.getByRole('button', { name: 'Start Sketch' })).toBeEnabled({
    timeout: 20_000,
  })
}

export async function sendSceneCommand(page: Page, cmd: EngineCommand) {
  await page.getByTestId('stream').evaluate(async (element, cmd) => {
    await element.playwrightScene!.commands.sendSceneCommand(cmd)
  }, cmd)
}

// Restore the camera used when a model is initially loaded.
export async function resetView(scene: SceneFixture) {
  // Keep the isometric framing used by the projected selections.
  // Plane hiding is deferred after execution. Wait for both the current model
  // and that visibility update so zoom-to-fit frames the model, not the planes.
  await expect
    .poll(
      () =>
        scene.streamWrapper.evaluate((element) => {
          const resource = element.playwrightScene
          const view = resource?.sceneInfra?.localRenderer
          return (
            !resource?.runtime.executing.value &&
            view?.isLoadedSceneCurrent() &&
            !view.hasVisibleDefaultPlanes
          )
        }),
      { timeout: 30_000 }
    )
    .toBe(true)
  await scene.streamWrapper.evaluate((element) =>
    element.playwrightScene!.sceneInfra!.camControls.viewIsometric({
      padding: 0.1,
    })
  )
}
