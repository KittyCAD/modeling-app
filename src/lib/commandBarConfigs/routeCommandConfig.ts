import type { RouterRegistryService } from '@src/lib/navigation/registry/contract'
import { reportRejection } from '@src/lib/trap'
import { openTelemetry } from '@src/lib/navigation/selection'
import { openSettings } from '@src/lib/settings/navigation'

import type { Command } from '@src/lib/commandTypes'
import { PATHS } from '@src/lib/navigation/paths'

export function createRouteCommands(
  router: RouterRegistryService,
  scopes: Command['scopes']
) {
  const RouteTelemetryCommand: Command = {
    scopes,
    name: 'Go to Telemetry',
    displayName: `Go to Telemetry`,
    description: 'View the Telemetry metrics',
    groupId: 'routes',
    icon: 'settings',
    needsReview: false,
    onSubmit: (_data) => {
      void Promise.resolve(openTelemetry(router)).catch(reportRejection)
    },
  }

  const RouteHomeCommand: Command = {
    scopes,
    name: 'Go to Home',
    displayName: `Go to Home`,
    description: 'Go to the home page',
    groupId: 'routes',
    icon: 'settings',
    needsReview: false,
    onSubmit: (_data) => {
      void Promise.resolve(router.navigate(PATHS.HOME)).catch(reportRejection)
    },
  }

  const RouteSettingsCommand: Command = {
    scopes,
    name: 'Go to Settings',
    displayName: `Go to Settings`,
    description: 'Go to the settings page',
    groupId: 'routes',
    icon: 'settings',
    needsReview: false,
    onSubmit: (_data) => {
      void Promise.resolve(openSettings(router)).catch(reportRejection)
    },
  }

  return {
    RouteTelemetryCommand,
    RouteHomeCommand,
    RouteSettingsCommand,
  }
}
