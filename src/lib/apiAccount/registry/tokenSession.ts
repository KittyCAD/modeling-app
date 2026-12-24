import {
  effect,
  signal,
  type ReadonlySignal,
  type Signal,
} from '@preact/signals-core'
import { factory, provide, service } from 'plankton'
import { authService } from '@src/lib/auth/registry/contract'
import { leaves } from '@src/lib/workspaces/layout'
import {
  type GlobalAreaProps,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { observeService } from '@src/registry/inputs'

export type TokenPlacement = NonNullable<GlobalAreaProps['placement']>
type Creation =
  | { status: 'pending' }
  | { status: 'ready'; id: string; secret: string }
  | { status: 'failed' }

export type TokenFlow = Signal<Creation | undefined>

export interface TokenSession {
  resume: (owner: TokenPlacement) => TokenFlow | undefined
  retain: (owner: TokenPlacement, flow: TokenFlow) => void
  revision: ReadonlySignal<number>
  changed: (revokedId?: string) => void
}

export const tokenSessionService = service<TokenSession>(
  'apiAccount.tokenSession'
)

// A request and its one-time result belong to one placement in one tab.
// The arrangement survives tab switches, but nothing here is serialized.
export const tokenSession = factory({
  dependencies: {
    auth: observeService(authService),
    tabs: observeService(workspaceTabsService),
  },
  create: ({ auth, tabs }) => {
    const active = signal<
      {
        owner: TokenPlacement
        tabId: string
        userId: string
        flow: TokenFlow
      }[]
    >([])
    const revision = signal(0)
    const session: TokenSession = {
      revision,
      changed(revokedId) {
        if (revokedId) {
          for (const { flow } of active.peek()) {
            const result = flow.peek()
            if (result?.status === 'ready' && result.id === revokedId)
              flow.value = undefined
          }
        }
        revision.value++
      },
      resume(owner) {
        const tabId = tabs.current.peek()?.activeId.peek()
        return active
          .peek()
          .find(
            (entry) =>
              entry.tabId === tabId &&
              entry.owner.arrangement === owner.arrangement &&
              entry.owner.id === owner.id
          )?.flow
      },
      retain(owner, flow) {
        const tabId = tabs.current.peek()?.activeId.peek()
        const userId = auth.current.peek()?.user.peek()?.id
        if (!tabId || !userId || session.resume(owner)) return
        active.value = [...active.peek(), { owner, tabId, userId, flow }]
      },
    }
    return {
      items: [provide(tokenSessionService, session)],
      start: () =>
        effect(() => {
          const entries = active.value
          if (!entries.length) return
          const identity = auth.current.value
          const userId = identity?.isLoggedIn.value
            ? identity.user.value?.id
            : undefined
          const open = tabs.current.value?.items.value
          const keep = entries.filter((entry) => {
            const { owner, tabId, flow } = entry
            if (!flow.value) return false
            if (
              userId === entry.userId &&
              open?.some((tab) => tab.id === tabId) &&
              leaves(owner.arrangement.get()).some(
                (item) => item.id === owner.id && item.areaId === 'api.tokens'
              )
            )
              return true
            flow.value = undefined
            return false
          })
          if (keep.length !== entries.length) active.value = keep
        }),
      dispose() {
        for (const { flow } of active.peek()) flow.value = undefined
        active.value = []
      },
    }
  },
})
