import type { Artifact } from '@rust/kcl-lib/bindings/Artifact'
import type { ExecOutcome } from '@rust/kcl-lib/bindings/ExecOutcome'
import type { KclValueView } from '@rust/kcl-lib/bindings/KclValueView'
import type { NodePath } from '@rust/kcl-lib/bindings/NodePath'
import type { Operation } from '@rust/kcl-lib/bindings/Operation'

// Private to executeForEditor in kcl-wasm-lib. Each batch owns its path table.
type Batch =
  | ['array', string, KclValueView[]]
  | ['operations', number, Operation[], (number | null)[], NodePath[]]
  | ['artifacts', [string, Artifact, number | null][], NodePath[]]

function copyPath(path: NodePath): NodePath {
  return { steps: path.steps.map((step) => ({ ...step })) }
}

// Keep the accumulator local to one execution. No partial state is published
// if a callback fails or the execution is superseded.
export async function collectEditorOutcome(
  execute: (
    receive: (batch: Batch) => void | Promise<void>
  ) => Promise<ExecOutcome>
): Promise<ExecOutcome> {
  const arrays = new Map<string, KclValueView[]>()
  const operations: ExecOutcome['operations']['map'] = {}
  let artifacts: ExecOutcome['artifactGraph']['map'] | undefined
  let lastYield = performance.now()

  const outcome = await execute((batch) => {
    switch (batch[0]) {
      case 'array': {
        const [, name, items] = batch
        const values = arrays.get(name) ?? []
        values.push(...items)
        arrays.set(name, values)
        break
      }
      case 'operations': {
        const [, moduleId, items, indices, paths] = batch
        for (const [i, op] of items.entries()) {
          const index = indices[i]
          if (index != null && 'nodePath' in op) {
            op.nodePath = copyPath(paths[index])
          }
        }
        operations[moduleId] ??= []
        operations[moduleId].push(...items)
        break
      }
      case 'artifacts': {
        const [, items, paths] = batch
        artifacts ??= {}
        for (const [id, artifact, index] of items) {
          if (index !== null && 'codeRef' in artifact) {
            artifact.codeRef.nodePath = copyPath(paths[index])
          }
          artifacts[id] = artifact
        }
        break
      }
    }
    // A microtask alone would keep input and heartbeat timers blocked.
    if (performance.now() - lastYield >= 8) {
      return new Promise<void>((resolve) => {
        const { port1, port2 } = new MessageChannel()
        port1.onmessage = () => {
          port1.close()
          port2.close()
          lastYield = performance.now()
          resolve()
        }
        port2.postMessage(null)
      })
    }
  })

  for (const [name, values] of arrays) {
    const variable = outcome.variables[name]
    if (variable?.type === 'HomArray' || variable?.type === 'Tuple') {
      variable.value = values
    }
  }
  Object.assign(outcome.operations.map, operations)
  if (artifacts) {
    outcome.artifactGraph.map = artifacts
  }
  return outcome
}
