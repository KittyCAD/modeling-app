import { service } from 'plankton'
import type { PluginInstallations } from '@src/lib/personalPlugins/installations'

export const personalPluginsService = service<PluginInstallations>(
  'personalPlugins.installations'
)
