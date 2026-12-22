import { openAccountSettings } from '@src/lib/settings/registry/accountSettings'
import type { RouterRegistryService } from '@src/registry/contracts/router'
import type { Command } from '@src/lib/commandTypes'
import { PATHS, webSafeJoin } from '@src/lib/paths'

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
      const path = webSafeJoin([PATHS.HOME, PATHS.TELEMETRY])
      void router.navigate(path)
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
      void router.navigate(PATHS.HOME)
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
      openAccountSettings('user', router)
    },
  }

  return {
    RouteTelemetryCommand,
    RouteHomeCommand,
    RouteSettingsCommand,
  }
}
