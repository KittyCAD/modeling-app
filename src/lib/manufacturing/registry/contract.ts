import { signal, type ReadonlySignal } from '@preact/signals-core'
import type { FactoryAccount } from '@src/lib/manufacturing/account'
import { contract, service } from 'plankton'

export type FactoryState = { view: ReturnType<typeof createJobView> } & (
  | { account: FactoryAccount; generation: number }
  | { message: string }
)

// Manufacturing has one active draft. Only the pane that opened it should
// present the form. Navigating from another tab targets the first jobs pane.
export function createJobView() {
  const target = signal<{ tabId: string; placementId?: string }>()
  return {
    target: target as ReadonlySignal<typeof target.value>,
    open(tabId: string, placementId?: string) {
      target.value = { tabId, placementId }
    },
    close() {
      target.value = undefined
    },
  }
}

export const { factoryService } = contract({
  factoryService: service<ReadonlySignal<FactoryState>>('factory.account'),
})
