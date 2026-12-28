import { appearancePreferences } from '@src/lib/appearance/registry/preferences'
import { zookeeperPreferences } from '@src/lib/zookeeper/registry/preferences'
import { engineConnectionPreferences } from '@src/lib/engineConnection/registry/preferences'
import { kclPreferences } from '@src/lib/kcl/registry/preferences'
import { projectLibrariesPreferences } from '@src/lib/projectLibraries/registry/preferences'
import { debugPreferences } from '@src/lib/debug/registry/preferences'
import { commandBarPreferences } from '@src/lib/commandBar/registry/preferences'
import { workspacesPreferences } from '@src/lib/workspaces/registry/preferences'
import { editorPreferences } from '@src/lib/codeEditor/registry/settings'
import { instantiateSettings } from '@src/lib/settings/extensionSettings'
import { autosavePreferences } from '@src/lib/save/autosave/registry/settings'
import type { Workspace } from '@src/lib/workspaces/layout'
import type { ProjectLibrarySetting } from '@src/lib/projectLibraries'
import type { ResolvedExtensionSettings } from '@src/lib/settings/extensionSettings'
import type { Setting } from '@src/lib/settings/Setting'
/** Supply the same built-in defaults to isolated consumers without a Registry. */
function domainDefaults() {
  return {
    app: {
      ...appearancePreferences.app,
      ...engineConnectionPreferences.app,
      ...kclPreferences.app,
      ...projectLibrariesPreferences.app,
      ...zookeeperPreferences.app,
    },
    debug: { ...debugPreferences.debug },
    modeling: { ...kclPreferences.modeling },
    projects: { ...projectLibrariesPreferences.projects },
    commandBar: { ...commandBarPreferences.commandBar },
    layout: { ...workspacesPreferences.layout },
    meta: { ...projectLibrariesPreferences.meta },
  }
}
type CoreDefinitions = ReturnType<typeof domainDefaults>
type CoreSettingsType = {
  [K in keyof CoreDefinitions]: ReturnType<
    typeof instantiateSettings<CoreDefinitions[K]>
  >
}

export type SettingsType = CoreSettingsType & {
  layout: CoreSettingsType['layout'] & {
    startupWorkspace: Setting<string | undefined>
    workspaces: Setting<readonly Workspace[]>
  }
  textEditor: ReturnType<typeof instantiateSettings<typeof editorPreferences>> &
    ReturnType<typeof instantiateSettings<typeof autosavePreferences>>
  app: CoreSettingsType['app'] & {
    libraries: Setting<ProjectLibrarySetting[]>
  }
  plugins: Record<string, Setting<boolean>>
}

export function withDomainDefaults(
  extensionSettings: ResolvedExtensionSettings = {}
) {
  // Standalone callers (including KCL fixtures) run without a Registry. Supply
  // the same definitions there, and instantiate each field exactly once.
  const definitions: ResolvedExtensionSettings = {
    ...domainDefaults(),
    textEditor: { ...editorPreferences, ...autosavePreferences },
    plugins: {},
  }
  for (const [category, fields] of Object.entries(extensionSettings)) {
    definitions[category] = { ...definitions[category], ...fields }
  }
  return definitions
}
export function createSettings(
  extensionSettings: ResolvedExtensionSettings = {}
): SettingsType {
  return createCatalogSettings(withDomainDefaults(extensionSettings))
}

/** A registry catalog already includes every installed owner. Removed fields
 * must stay absent even when a standalone fixture would provide defaults. */
export function createCatalogSettings(
  definitions: ResolvedExtensionSettings
): SettingsType {
  return Object.fromEntries(
    Object.entries(definitions).map(([category, fields]) => [
      category,
      instantiateSettings(fields),
    ])
  ) as SettingsType
}
