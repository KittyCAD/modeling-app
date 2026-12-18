import { routerService } from '@src/registry/contracts/router'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { workspaceTabHistory } from '@src/lib/workspaces/tabs'
import { PATHS } from '@src/lib/routePaths'
import { useSignals } from '@preact/signals-react/runtime'
import UserSidebarMenu from '@src/lib/auth/UserSidebarMenu'
import { isDesktop } from '@src/lib/isDesktop'
import { reportRejection } from '@src/lib/trap'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import {
  accountSettingsNavigation,
  type AccountSettingsSection,
} from '@src/lib/settings/registry/accountSettings'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import { observeService } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'
import { useEffect, useState } from 'react'

function AccountMenu({
  auth,
  onOpenSettings,
  onOpenAccount,
}: {
  auth: AuthRegistryService
  onOpenAccount?: () => void
  onOpenSettings: (section: AccountSettingsSection) => void
}) {
  const user = auth.useUser()
  const userId = user?.id
  const [hasMultipleEnvironments, setHasMultipleEnvironments] = useState(false)
  useEffect(() => {
    if (!isDesktop()) return
    let active = true
    auth
      .hasMultipleSignedInEnvironments()
      .then((hasMultiple) => {
        if (active) setHasMultipleEnvironments(hasMultiple)
      })
      .catch(reportRejection)
    return () => {
      active = false
    }
  }, [auth, userId])

  return (
    <UserSidebarMenu
      user={user}
      hasMultipleEnvironments={hasMultipleEnvironments}
      onOpenSettings={onOpenSettings}
      onOpenAccount={onOpenAccount}
      onSignOut={() => auth.send({ type: 'Log out' })}
      onSignOutAll={() => auth.send({ type: 'Log out all' })}
    />
  )
}

export default factory({
  key: 'auth.account-menu',
  dependencies: {
    auth: observeService(authService),
    settings: accountSettingsNavigation,
    router: observeService(routerService),
    tabs: observeService(workspaceTabsService),
  },
  create: ({ auth, settings, tabs, router }) => {
    function AccountMenuItem() {
      useSignals()
      const account = auth.current.value
      const store = tabs.current.value
      const navigation = router.current.value
      const openAccount =
        store && navigation
          ? () => {
              const href = PATHS.HOME + '?workspace=account'
              const existing = store.items
                .peek()
                .find((tab) => tab.scope === 'global' && tab.href === href)
              void Promise.resolve(
                navigation.navigate(href, {
                  state: existing
                    ? workspaceTabHistory(existing.id)
                    : workspaceTabHistory('home:' + crypto.randomUUID()),
                })
              ).catch(reportRejection)
            }
          : undefined
      return account ? (
        <AccountMenu
          auth={account}
          onOpenSettings={settings.open}
          onOpenAccount={openAccount}
        />
      ) : null
    }
    return {
      items: [
        contribute(appHeaderEndItemsFacet, () => ({
          id: 'account.menu',
          order: 1000,
          Component: AccountMenuItem,
        })),
      ],
    }
  },
})
