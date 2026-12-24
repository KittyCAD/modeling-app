import type { UserFeaturesRegistryService } from '@src/registry/contracts/userFeatures'
import { globalScope } from '@src/lib/workspaces/registry/globalScope'
import {
  globalWorkspaceOptions,
  matchesWorkspace,
  type WorkspaceCandidate,
} from '@src/lib/workspaces/matching'
import { libraryView } from '@src/lib/workspaces/presets'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'

export function startupOptions(definitions: readonly WorkspaceCandidate[]) {
  return globalWorkspaceOptions(
    definitions.filter((candidate) =>
      matchesWorkspace(candidate, { tab: { scope: globalScope.id } })
    )
  )
}

export function hasHomeComposer(areas: readonly AreaContribution[]) {
  return areas.some(
    (area) => area.scope === 'global' && area.id === 'home.composer'
  )
}

/** Keep unavailable preferences on disk so a returning contributor restores the choice. */
export function startupWorkspace(
  preference: string | undefined,
  definitions: readonly WorkspaceCandidate[],
  areas: readonly AreaContribution[],
  features: Pick<UserFeaturesRegistryService, 'has'> | undefined
) {
  if (
    preference &&
    startupOptions(definitions).some((option) => option.id === preference)
  )
    return preference
  const homebase = features?.has('zds_homebase', false) ?? true
  return homebase && hasHomeComposer(areas) ? 'home.dashboard' : libraryView.id
}
