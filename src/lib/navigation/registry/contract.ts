import { inputs, observeService } from '@src/registry/inputs'
import type { ReadonlySignal } from '@preact/signals-core'
import { contract, service } from 'plankton'
import type { Entry, Navigate } from '@src/lib/navigation/entry'
import type { Navigation } from '@src/lib/navigation/navigation'

import type { ActiveWorkspace } from '@src/lib/workspaces/tabs'
import type { Selection } from '@src/lib/navigation/selection'

/** Commands select a destination. The host commits only the winning load. */
export type RouterRegistryService = {
  selection: ReadonlySignal<Selection>
  isReady: ReadonlySignal<boolean>
  navigate: Navigate
  commit: (entry: Entry) => void
  cancelPending: Navigation['cancelPending']
  connect: (
    navigate: Navigate,
    cancelPending?: Navigation['cancelPending']
  ) => () => void
}
export type BrowserBoundary = {
  start: (
    service: RouterRegistryService,
    selection: () => ActiveWorkspace | undefined,
    beginVisit: () => void
  ) => () => void
}

export const routerContract = contract({
  browserNavigationService: service<{
    mount: (boundary: BrowserBoundary) => () => void
  }>('navigation.browser'),
  routerService: service<RouterRegistryService>('router.service'),
})

export const { routerService, browserNavigationService } = routerContract

export const observations = inputs({
  routerService: observeService(routerService),
})
