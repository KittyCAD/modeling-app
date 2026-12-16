import { getFileRoute } from '@src/lib/paths'
import { getProjectShellBasePath } from '@src/lib/projectSession/next/routePaths'
import { buildDialogUrl, PATHS } from '@src/lib/routePaths'
import {
  projectSession,
  type ProjectSessionService,
} from '@src/registry/contracts/projectSession'
import {
  routerService,
  type RouterRegistryService,
} from '@src/registry/contracts/router'
import { observeService } from '@src/registry/inputs'
import { factory } from 'plankton'
import { matchPath } from 'react-router-dom'

export type AccountSettingsSection = 'user' | 'keybindings'

export function openAccountSettings(
  section: AccountSettingsSection,
  navigation: RouterRegistryService,
  legacySession: ProjectSessionService | undefined
) {
  const { pathname, search } = navigation.location.value
  const routeBase =
    getProjectShellBasePath(pathname) ??
    matchPath({ path: PATHS.LIBRARY + '/:libraryId', end: false }, pathname)
      ?.pathnameBase
  if (routeBase) {
    void navigation.navigate(
      buildDialogUrl(routeBase, PATHS.SETTINGS, search, section)
    )
    return
  }

  const legacyFile = pathname.startsWith(`${PATHS.FILE}/`)
    ? legacySession?.project.value?.executingPathSignal.value?.value
    : undefined
  const base = legacyFile ? getFileRoute(legacyFile) : PATHS.HOME
  void navigation.navigate(buildDialogUrl(base, PATHS.SETTINGS, '', section))
}

export const accountSettingsNavigation = factory({
  key: 'settings.account-navigation',
  dependencies: {
    router: observeService(routerService),
    legacySession: observeService(projectSession),
  },
  create: ({ router, legacySession }) => ({
    exports: {
      open: (section: AccountSettingsSection) => {
        const navigation = router.current.value
        if (!navigation) return

        openAccountSettings(section, navigation, legacySession.current.value)
      },
    },
  }),
})
