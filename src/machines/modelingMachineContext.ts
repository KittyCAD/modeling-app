import { createContext, type MutableRefObject } from 'react'
import type { Actor, Prop, SnapshotFrom } from 'xstate'
import type { modelingMachine } from '@src/machines/modelingMachine'
import type { LegacyProjectMetadata } from '@src/lib/project'

/** React presentation borrows the actor owned by its route or editor view. */
export interface ModelingMachineContextValue {
  state: SnapshotFrom<typeof modelingMachine>
  context: SnapshotFrom<typeof modelingMachine>['context']
  send: Prop<Actor<typeof modelingMachine>, 'send'>
  actor: Actor<typeof modelingMachine>
  theProject: MutableRefObject<LegacyProjectMetadata | undefined>
}
export const ModelingMachineContext = createContext(
  {} as ModelingMachineContextValue
)
