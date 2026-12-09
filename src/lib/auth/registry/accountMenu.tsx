import { useSignals } from '@preact/signals-react/runtime'
import UserSidebarMenu from '@src/lib/auth/UserSidebarMenu'
import { isDesktop } from '@src/lib/isDesktop'
import { reportRejection } from '@src/lib/trap'
import { accountMenuService } from '@src/lib/auth/registry/accountMenuContract'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import { observeService } from '@src/registry/inputs'
import { factory, provide } from 'plankton'
import { useEffect, useState } from 'react'

function AccountMenu({
  auth,
  settingsBasePath,
}: {
  auth: AuthRegistryService
  settingsBasePath?: string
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
      settingsBasePath={settingsBasePath}
      onSignOut={() => auth.send({ type: 'Log out' })}
      onSignOutAll={() => auth.send({ type: 'Log out all' })}
    />
  )
}

export default factory({
  key: 'auth.account-menu',
  dependencies: { auth: observeService(authService) },
  create: ({ auth }) => {
    function AccountMenuItem({
      settingsBasePath,
    }: {
      settingsBasePath?: string
    }) {
      useSignals()
      const account = auth.current.value
      return account ? (
        <AccountMenu auth={account} settingsBasePath={settingsBasePath} />
      ) : null
    }
    return {
      items: [provide(accountMenuService, { Component: AccountMenuItem })],
    }
  },
})
