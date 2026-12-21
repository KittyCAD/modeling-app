import { deferOperation } from '@src/lib/commands/operation'
import type { NavigateFunction } from 'react-router-dom'

import type { Command } from '@src/lib/commandTypes'
import { PATHS, webSafeJoin } from '@src/lib/paths'

export function createRouteCommands(
  navigate: NavigateFunction,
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
    operation: deferOperation((_data) => {
      const path = webSafeJoin([PATHS.HOME, PATHS.TELEMETRY])
      void navigate(path)
    }),
  }

  const RouteHomeCommand: Command = {
    scopes,
    name: 'Go to Home',
    displayName: `Go to Home`,
    description: 'Go to the home page',
    groupId: 'routes',
    icon: 'settings',
    needsReview: false,
    operation: deferOperation((_data) => {
      void navigate(PATHS.HOME)
    }),
  }

  const RouteSettingsCommand: Command = {
    scopes,
    name: 'Go to Settings',
    displayName: `Go to Settings`,
    description: 'Go to the settings page',
    groupId: 'routes',
    icon: 'settings',
    needsReview: false,
    operation: deferOperation((_data) => {
      void navigate(PATHS.HOME_SETTINGS)
    }),
  }

  return {
    RouteTelemetryCommand,
    RouteHomeCommand,
    RouteSettingsCommand,
  }
}
