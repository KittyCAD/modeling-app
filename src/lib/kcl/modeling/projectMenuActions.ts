import { type ReadonlySignal, signal } from '@preact/signals-core'
import type { Command } from '@src/lib/commandTypes'

/** Each Modeling view lends just its export/Make commands. Actors and native models remain private. */
export interface ModelingMenuTarget {
  readonly projectRoot: string
  readonly source: string | undefined
  readonly commands: ReadonlySignal<readonly Command[]>
  select: (command: Command) => void
}

export function createModelingMenuTargets() {
  let nextId = 0
  const targets = signal<readonly (ModelingMenuTarget & { id: string })[]>([])
  return {
    targets,
    register: (target: ModelingMenuTarget) => {
      const registered = { ...target, id: String(++nextId) }
      targets.value = [...targets.peek(), registered]
      return () => {
        targets.value = targets.peek().filter((item) => item !== registered)
      }
    },
  }
}
