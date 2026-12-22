import { openSettings } from '@src/lib/settings/navigation'
import type { ProjectSessionService } from '@src/lib/projectSession/next/contract'
import { openTelemetry, selectedShell } from '@src/lib/navigation/selection'
import { PATHS } from '@src/lib/routePaths'
import {
  commandsFacet,
  GLOBAL_COMMAND_SCOPES,
} from '@src/registry/contracts/commands'
import { observations as routerObservations } from '@src/lib/navigation/registry/contract'
import { contribute, factory, type InputOf } from 'plankton'

/** Commands capture the opening offered by the palette and reject it after a project switch. */
export function projectRouteCommands(projects: ProjectSessionService) {
  return factory({
    dependencies: { router: routerObservations },
    create: ({ router }) => ({
      items: (
        [
          {
            name: 'Go to Settings',
            path: PATHS.SETTINGS,
            description: 'Go to the settings page',
          },
          {
            name: 'Go to Telemetry',
            path: PATHS.TELEMETRY,
            description: 'View the Telemetry metrics',
          },
        ] as const
      ).map(({ name, path, description }) =>
        contribute(commandsFacet, () => {
          const session = projects.currentSession.value
          return {
            name,
            displayName: name,
            description,
            groupId: 'routes',
            icon: 'settings',
            scopes: GLOBAL_COMMAND_SCOPES,
            needsReview: false,
            disabled: !session,
            hideFromSearch: !session,
            onSubmit: () => {
              if (
                !session ||
                session.signal.aborted ||
                projects.currentSession.value !== session
              )
                return new Error(
                  'The project that opened this command is no longer active'
                )
              const navigation = router.routerService.current.value
              if (!navigation || !selectedShell(navigation)?.project)
                return new Error('No project route is active')
              return path === PATHS.SETTINGS
                ? openSettings(navigation, {})
                : openTelemetry(navigation)
            },
          } satisfies InputOf<typeof commandsFacet>
        })
      ),
    }),
  })
}
