import { getFileRoute } from '@src/lib/paths'
import { getProjectShellBasePath } from '@src/lib/projectSession/next/routePaths'
import { buildDialogUrl, PATHS } from '@src/lib/routePaths'
import { projectSession } from '@src/registry/contracts/projectSession'
import { routerService } from '@src/registry/contracts/router'
import { observeService } from '@src/registry/inputs'
import { factory } from 'plankton'

export type AccountSettingsSection = 'user' | 'keybindings'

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

        const { pathname, search } = navigation.location.value
        const shellBase = getProjectShellBasePath(pathname)
        if (shellBase) {
          void navigation.navigate(
            buildDialogUrl(shellBase, PATHS.SETTINGS, search, section)
          )
          return
        }

        const legacyFile = pathname.startsWith(`${PATHS.FILE}/`)
          ? legacySession.current.value?.project.value?.executingPathSignal
              .value?.value
          : undefined
        const base = legacyFile ? getFileRoute(legacyFile) : PATHS.HOME
        void navigation.navigate(
          buildDialogUrl(base, PATHS.SETTINGS, '', section)
        )
      },
    },
  }),
})
