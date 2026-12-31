import { service } from 'plankton'
import type { InstalledPluginSettings } from '@src/lib/personalPlugins/installations'

// Settings observes this service because the account can disappear while
// the dialog is open. The service belongs to the current account's host.
export const personalPluginsService = service<
  InstalledPluginSettings & { settled: () => Promise<void> }
>('personalPlugins.installations')
