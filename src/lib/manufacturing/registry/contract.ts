import type { ReadonlySignal } from '@preact/signals-core'
import type { FactoryAccount } from '@src/lib/manufacturing/account'
import { contract, service } from 'plankton'

export function isManufactureProject(id: string | null) {
  return (
    id === 'manufacture-project' ||
    id === 'manufacture-kcl' ||
    id === 'manufacture-file'
  )
}

export type FactoryState =
  | { account: FactoryAccount; generation: number }
  | { message: string }

export const { factoryService } = contract({
  factoryService: service<ReadonlySignal<FactoryState>>('factory.account'),
})
