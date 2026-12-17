import type { ReadonlySignal } from '@preact/signals-core'
import { factory } from 'plankton'
import {
  createScenePresentationPreferences,
  type LocalRendererPreferences,
} from '@src/lib/kcl/scene/presentationPreferences'
import { kclExecutionSettingsFactory } from '@src/lib/kcl/scene/executionSettingsRegistry'
import type { SceneExecutionInput } from '@src/lib/assemblyInstructions/execute'
import {
  executePage,
  pageGeometry,
  type CurrentAssembly,
} from '@src/lib/javascriptPages/execute'
import { observations as settingsInputs } from '@src/registry/contracts/settings'
import { observations as wasmInputs } from '@src/registry/contracts/wasm'
import { observations as authInputs } from '@src/lib/auth/registry/contract'

type PageInput = Pick<
  SceneExecutionInput,
  'src' | 'contents' | 'signal' | 'capture' | 'projectRoot'
> & { currentAssembly?: CurrentAssembly }

export type PageEngine = {
  preferences: ReadonlySignal<LocalRendererPreferences>
  revision: ReadonlySignal<string>
  execute: (input: PageInput) => ReturnType<typeof executePage>
  geometry: (input: PageInput) => ReturnType<typeof pageGeometry>
}
export const pageEngine = factory({
  dependencies: {
    settings: settingsInputs,
    wasm: wasmInputs,
    auth: authInputs,
    native: kclExecutionSettingsFactory,
  },
  create: ({ settings, wasm, auth, native }) => {
    const preferences = createScenePresentationPreferences(
      () => settings.settingsService.required().current.value
    )
    const sceneInput = (input: PageInput) => ({
      ...input,
      wasm: wasm.wasmPromiseFacet.value,
      settings: settings.settingsService.required(),
      native,
      token: auth.authService.current.peek()?.token.peek(),
    })
    return {
      exports: {
        preferences: preferences.localRenderer,
        execute: (input) => executePage(sceneInput(input)),
        geometry: (input) => pageGeometry(sceneInput(input), input.src),
        revision: native.executeRevision,
      } satisfies PageEngine,
      dispose: preferences.dispose,
    }
  },
})
