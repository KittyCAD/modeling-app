import type { UserFeaturesRegistryService } from '@src/registry/contracts/userFeatures'

export function isSceneBrowserEnabled(
  features: Pick<UserFeaturesRegistryService, 'context'> | undefined
): boolean {
  const ids: ReadonlySet<string> | undefined =
    features?.context.value.featureIds
  return ids?.has('scene_browser') ?? false
}
