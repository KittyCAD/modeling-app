import { getProjectShellBasePath } from '@src/lib/projectSession/next/routePaths'
import { buildDialogUrl, PATHS } from '@src/lib/routePaths'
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
  navigation: RouterRegistryService
) {
  const { pathname, search } = navigation.location.value
  const routeBase =
    getProjectShellBasePath(pathname) ??
    matchPath({ path: PATHS.LIBRARY + '/:libraryId', end: false }, pathname)
      ?.pathnameBase ??
    matchPath({ path: PATHS.HOME, end: false }, pathname)?.pathnameBase
  if (routeBase) {
    void navigation.navigate(
      buildDialogUrl(routeBase, PATHS.SETTINGS, search, section)
    )
    return
  }

  void navigation.navigate(
    buildDialogUrl(PATHS.HOME, PATHS.SETTINGS, '', section)
  )
}

export const accountSettingsNavigation = factory({
  key: 'settings.account-navigation',
  dependencies: {
    router: observeService(routerService),
  },
  create: ({ router }) => ({
    exports: {
      open: (section: AccountSettingsSection) => {
        const navigation = router.current.value
        if (!navigation) return

        openAccountSettings(section, navigation)
      },
    },
  }),
})
