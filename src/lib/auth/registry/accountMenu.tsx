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
}: {
  auth: AuthRegistryService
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
  },
  create: ({ auth, settings }) => {
    function AccountMenuItem() {
      useSignals()
      const account = auth.current.value
      return account ? (
        <AccountMenu auth={account} onOpenSettings={settings.open} />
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
