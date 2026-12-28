import { useSignals } from '@preact/signals-react/runtime'
import { useSelector } from '@xstate/react'
import { Announcements } from '@src/components/Announcements'
import { authService } from '@src/lib/auth/registry/contract'
import { commandSystemService } from '@src/registry/contracts/commands'
import { useApp } from '@src/lib/boot'
import { librarySearch } from '@src/lib/home/librarySearch'
import { libraryNavigation } from '@src/lib/home/navigation'
import { routerService } from '@src/lib/navigation/registry/contract'
import { libraryView } from '@src/lib/workspaces/presets'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { keymapService } from '@src/registry/contracts/keymap'
import { type ReactNode, useMemo } from 'react'

export function HomeAnnouncements({
  workspaceId,
  children,
}: {
  workspaceId?: string
  children: ReactNode
}) {
  if (workspaceId !== 'home.dashboard' && workspaceId !== libraryView.id)
    return children
  return (
    <HomeFeed libraries={workspaceId === libraryView.id}>{children}</HomeFeed>
  )
}

function HomeFeed({
  libraries,
  children,
}: {
  libraries: boolean
  children: ReactNode
}) {
  useSignals()
  const { registry } = useApp()
  const auth = registry.optional(authService)
  const commands = registry.optional(commandSystemService)
  const closed = useSelector(commands?.actor, (state) =>
    state?.matches('Closed')
  )
  const search = useMemo(() => librarySearch(registry), [registry])
  if (!auth || !commands) return children

  const navigation = libraryNavigation(
    registry.required(routerService),
    registry.required(workspaceTabsService)
  )
  const canOpen = navigation.dashboard && closed && !(libraries && search.query)
  return (
    <Announcements
      token={auth.token.value}
      popupUserId={canOpen ? auth.user.value?.id : undefined}
      suspendShortcuts={registry.optional(keymapService)?.suspendListening}
    >
      {children}
    </Announcements>
  )
}
