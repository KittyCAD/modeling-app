import type {
  PreparedProjectSettings,
  ProjectSettingsTarget,
} from '@src/lib/settings/project'
import { service, Facet } from 'plankton'

/**
 * Read a project's settings before making it active. Apply them once its project
 * session exists, and bind settings cleanup and project writes to that session.
 */
export const projectSettingsService = service<{
  prepare: (
    target: ProjectSettingsTarget,
    signal: AbortSignal
  ) => Promise<PreparedProjectSettings>
}>('settings.project')

interface AccountSection {
  id: string
  Component: React.ComponentType
}
export const accountSectionsFacet = new Facet<
  AccountSection,
  readonly AccountSection[]
>('settings.accountSections', (items) => items)
