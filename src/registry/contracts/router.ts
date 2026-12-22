import { inputs, observeService } from '@src/registry/inputs'
import type { ReadonlySignal } from '@preact/signals-core'
import { contract, service } from 'plankton'
import type { Entry, Navigate } from '@src/lib/navigation/entry'

export type RouterRuntimeValues = {
  location: Entry
  navigate: Navigate
}

/**
 * Shared app routing service.
 *
 * The service is constructed before the browser boundary is mounted, so its public
 * values are non-nullable while `isReady` records whether they have been seeded
 * from an active router runtime.
 */
export type RouterRegistryService = {
  location: ReadonlySignal<Entry>
  isReady: ReadonlySignal<boolean>
  navigate: Navigate
  getLocation: () => Entry
  setLocation: (location: Entry) => void
  setNavigate: (navigate: Navigate) => () => void
  seed: (values: RouterRuntimeValues) => () => void
  reset: () => void
}
export const routerContract = contract({
  routerService: service<RouterRegistryService>('router.service'),
})

export const { routerService } = routerContract

export const observations = inputs({
  routerService: observeService(routerService),
})
