import { signal, type ReadonlySignal } from '@preact/signals-core'
import type { FactoryAccount } from '@src/lib/manufacturing/account'
import { createReceiptNavigation } from '@src/lib/manufacturing/navigation'
import { contract, service } from 'plankton'

export type FactoryState = { view: ReturnType<typeof createJobView> } & (
  | { account: FactoryAccount; generation: number }
  | { message: string }
)

// Manufacturing has one active draft. Only the pane that opened it should
// present the form. Navigating from another tab targets the first jobs pane.
export function createJobView() {
  let navigation = 0
  const target = signal<{ tabId: string; placementId?: string }>()
  return {
    receipts: createReceiptNavigation(),
    target: target as ReadonlySignal<typeof target.value>,
    // A newer request or a direct change of view supersedes an in-flight route.
    beginNavigation() {
      const request = ++navigation
      return () => request === navigation
    },
    open(tabId: string, placementId?: string) {
      navigation++
      target.value = { tabId, placementId }
    },
    close() {
      navigation++
      target.value = undefined
    },
  }
}

export const { factoryService } = contract({
  factoryService: service<ReadonlySignal<FactoryState>>('factory.account'),
})
