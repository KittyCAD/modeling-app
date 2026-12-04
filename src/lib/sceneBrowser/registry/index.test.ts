import type { Feature } from '@kittycad/lib'
import { signal } from '@preact/signals-core'
import {
  modelingInteractionViewsFacet,
  type ModelingViewContext,
} from '@src/lib/kcl/registry/contract'
import type { UserFeaturesContext } from '@src/machines/userFeaturesMachine'
import type { EngineSceneExtensionContext } from '@src/registry/contracts/engineScene'
import { engineSceneViewExtensionsFacet } from '@src/registry/contracts/engineScene'
import {
  userFeaturesService,
  type UserFeaturesRegistryService,
} from '@src/registry/contracts/userFeatures'
import { sceneBrowserExtension } from '@src/lib/sceneBrowser/registry'
import { provide, Registry } from 'plankton'
import { expect, it } from 'vitest'

it('gates both viewport integrations and requires a scoped surface in the Modeling view', async () => {
  const features = signal({
    featureIds: new Set<Feature>(),
  } as UserFeaturesContext)
  const registry = new Registry()
  await registry.configure([
    provide(userFeaturesService, {
      context: features,
    } as UserFeaturesRegistryService),
    sceneBrowserExtension,
  ])

  try {
    const [legacy] = registry.get(engineSceneViewExtensionsFacet)
    const [modeling] = registry.get(modelingInteractionViewsFacet)
    const surface = signal(undefined)
    const ownedView = { featureTreeSurface: surface } as ModelingViewContext
    const legacyContext = {} as EngineSceneExtensionContext
    const session = { id: 'modeling' }

    expect(legacy.shouldRegister?.(legacyContext)).toBe(false)
    expect(modeling.matches(ownedView, session)).toBe(false)

    const flags = new Set<Feature>()
    const rawFlagIds: Set<string> = flags
    rawFlagIds.add('scene_browser')
    features.value = { ...features.value, featureIds: flags }
    expect(legacy.shouldRegister?.(legacyContext)).toBe(true)
    expect(modeling.matches(ownedView, session)).toBe(true)
    expect(modeling.matches({} as ModelingViewContext, session)).toBe(false)

    features.value = { ...features.value, featureIds: new Set() }
    expect(legacy.shouldRegister?.(legacyContext)).toBe(false)
    expect(modeling.matches(ownedView, session)).toBe(false)
  } finally {
    await registry.dispose()
  }
})
