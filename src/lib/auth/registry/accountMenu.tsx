import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { useSignals } from '@preact/signals-react/runtime'
import UserSidebarMenu from '@src/lib/auth/UserSidebarMenu'
import { isDesktop } from '@src/lib/isDesktop'
import openWindow from '@src/lib/openWindow'
import { reportRejection } from '@src/lib/trap'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import {
  accountSettingsNavigation,
  type AccountSettingsSection,
} from '@src/lib/settings/registry/accountSettings'
import {
  type AccountMenuLink,
  accountMenuLinksFacet,
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import { observe, observeService } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'
import { useEffect, useState } from 'react'

function AccountMenu({
  auth,
  links,
  onOpenSettings,
  onOpenAccount,
}: {
  auth: AuthRegistryService
  links: readonly AccountMenuLink[]
  onOpenAccount: () => void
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
      links={links}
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
    links: observe(accountMenuLinksFacet),
    settings: accountSettingsNavigation,
    tabs: observeService(workspaceTabsService),
  },
  create: ({ auth, links, settings, tabs }) => {
    const openAccount = () => {
      void tabs
        .required()
        .openGlobal('account', 'account.profile')
        .catch(reportRejection)
    }
    function AccountMenuItem() {
      useSignals()
      const account = auth.current.value
      return account ? (
        <AccountMenu
          auth={account}
          links={links.value}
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
      start: () =>
        window.electron?.menuOn(({ menuLabel }) => {
          if (menuLabel !== 'Help.Manage account') return
          if (auth.current.peek()?.isLoggedIn.peek()) openAccount()
          else openWindow(withSiteBaseURL('/account')).catch(reportRejection)
        }),
    }
  },
})
