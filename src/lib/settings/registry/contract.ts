import type {
  PreparedProjectSettings,
  ProjectSettingsTarget,
} from '@src/lib/settings/project'
import { service } from 'plankton'

/** Load settings before selecting an opening, then bind publication and writes to its lifetime. */
export const projectSettingsService = service<{
  prepare: (
    target: ProjectSettingsTarget,
    signal: AbortSignal
  ) => Promise<PreparedProjectSettings>
}>('settings.project')
