import { openSettings } from '@src/lib/settings/navigation'
import type { ProjectSessionService } from '@src/lib/projectSession/next/contract'
import { getProjectShellBasePath } from '@src/lib/projectSession/next/routePaths'
import { buildDialogUrl, PATHS } from '@src/lib/routePaths'
import {
  commandsFacet,
  GLOBAL_COMMAND_SCOPES,
} from '@src/registry/contracts/commands'
import { observations as routerObservations } from '@src/registry/contracts/router'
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
              const base =
                navigation &&
                getProjectShellBasePath(navigation.location.value.pathname)
              if (!navigation || !base)
                return new Error('No project route is active')
              if (path === PATHS.SETTINGS) return openSettings(navigation, {})
              const destination = buildDialogUrl(
                base,
                path,
                navigation.location.value.search
              )
              const { pathname, search } = navigation.location.value
              if (destination === pathname + search) return
              return navigation.navigate(destination)
            },
          } satisfies InputOf<typeof commandsFacet>
        })
      ),
    }),
  })
}
