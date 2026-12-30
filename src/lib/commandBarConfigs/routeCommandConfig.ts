import { deferOperation } from '@src/lib/commands/operation'
import type { RouterRegistryService } from '@src/lib/navigation/registry/contract'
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
    operation: deferOperation(() => openTelemetry(router)),
  }

  const RouteHomeCommand: Command = {
    scopes,
    name: 'Go to Home',
    displayName: `Go to Home`,
    description: 'Go to the home page',
    groupId: 'routes',
    icon: 'settings',
    needsReview: false,
    operation: deferOperation(() => router.navigate(PATHS.HOME)),
  }

  const RouteSettingsCommand: Command = {
    scopes,
    name: 'Go to Settings',
    displayName: `Go to Settings`,
    description: 'Go to the settings page',
    groupId: 'routes',
    icon: 'settings',
    needsReview: false,
    operation: deferOperation(() => openSettings(router)),
  }

  return {
    RouteTelemetryCommand,
    RouteHomeCommand,
    RouteSettingsCommand,
  }
}
