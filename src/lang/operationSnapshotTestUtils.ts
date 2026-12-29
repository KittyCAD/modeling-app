import type { Operation } from '@rust/kcl-lib/bindings/Operation'
import type { FeatureTreeReader, OperationsByModule } from '@src/lang/wasm'
import { assert } from 'vitest'

type TestHistory = { map: { [moduleId: number]: Operation[] | undefined } }

export function readOperationHistory(
  snapshot: OperationsByModule
): TestHistory {
  const reader = snapshot.featureTree as
    | (FeatureTreeReader & { getRawHistoryForTests(): TestHistory })
    | undefined
  assert(
    typeof reader?.getRawHistoryForTests === 'function',
    'Expected an execution reader from the integration-test-history Wasm build'
  )
  return reader.getRawHistoryForTests()
}

export function getAllOperations(snapshot: OperationsByModule): Operation[] {
  return Object.values(readOperationHistory(snapshot).map).flatMap(
    (rows) => rows ?? []
  )
}
