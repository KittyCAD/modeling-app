import type { RouterRegistryService } from '@src/lib/navigation/registry/contract'
import {
  openSettings,
  type SettingsSection,
} from '@src/lib/settings/navigation'
import { reportRejection } from '@src/lib/trap'
import type { MenuLabels } from '@src/menu/channels'

export const settingsMenuSections: Partial<
  Record<MenuLabels, SettingsSection>
> = {
  'File.Preferences.User settings': { tab: 'user' },
  'File.Preferences.Keybindings': { tab: 'keybindings' },
  'File.Preferences.User default units': { tab: 'user', target: 'defaultUnit' },
  'File.Preferences.Project settings': { tab: 'project' },
  'Edit.Change project directory': { tab: 'user', target: 'libraries' },
}

export function openSettingsFromMenu(
  router: RouterRegistryService,
  section: SettingsSection
) {
  void Promise.resolve(openSettings(router, section)).catch(reportRejection)
}
