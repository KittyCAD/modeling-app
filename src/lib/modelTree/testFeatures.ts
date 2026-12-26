import { type Feature, users } from '@kittycad/lib'
import { waitForProjectShellSettled } from '@src/lib/projectSession/next/feature'
import {
  UserFeaturesState,
  UserFeaturesTransition,
} from '@src/machines/userFeaturesMachine'
import { userFeaturesService } from '@src/registry/contracts/userFeatures'
import type { Registry } from 'plankton'
import { vi } from 'vitest'
import { waitFor } from 'xstate'

export async function setFeatures(registry: Registry, ...ids: Feature[]) {
  const features = registry.required(userFeaturesService)
  const response = vi.spyOn(users, 'user_features_get').mockResolvedValueOnce({
    features: ids.map((id) => ({ id })),
  })
  try {
    features.send(
      features.ready.value
        ? { type: UserFeaturesTransition.Refresh }
        : { type: UserFeaturesTransition.Load, token: 'test-token' }
    )
    await waitFor(features.actor, (state) =>
      state.matches(UserFeaturesState.Ready)
    )
    await waitForProjectShellSettled(registry)
  } finally {
    response.mockRestore()
  }
}
