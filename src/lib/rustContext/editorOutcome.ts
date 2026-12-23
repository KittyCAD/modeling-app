import type {
  Artifact,
  CapSubType,
  CodeRef,
  SketchBlockConstraintType,
} from '@rust/kcl-lib/bindings/Artifact'
import type { ExecOutcome } from '@rust/kcl-lib/bindings/ExecOutcome'
import type { KclValueView } from '@rust/kcl-lib/bindings/KclValueView'
import type { NodePath } from '@rust/kcl-lib/bindings/NodePath'
import type { Operation } from '@rust/kcl-lib/bindings/Operation'
import { isArray } from '@src/lib/utils'

type Solid = Extract<KclValueView, { type: 'Solid' }>
type Instance = [originalId: string, id: string, artifactId: string]

type Range = CodeRef['range']
type ArtifactItem =
  | { full: [string | null, Artifact, number | null] }
  | {
      constraint: [
        string,
        number,
        number,
        SketchBlockConstraintType,
        Range,
        number,
      ]
    }
  | { segment: [string, string, string | null, string | null, Range, number] }
  | { wall: [string, string, string, string, Range, number] }
  | { cap: [string, CapSubType, string, string, Range, number] }

// Private to executeForEditor in kcl-wasm-lib. Each batch owns its path table.
type Batch =
  | ['array', string, (KclValueView | Instance)[]]
  | [
      'operations',
      number,
      (Operation | number)[],
      (number | null)[],
      NodePath[],
    ]
  | ['artifacts', ArtifactItem[], NodePath[]]

// Only used on records parsed from JSON. Copy nested objects too so an edit
// to one instance cannot change the template or another instance.
function copyJson<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value
  }
  if (isArray(value)) {
    return value.map(copyJson) as T
  }
  const copy = { ...value }
  for (const key in copy) {
    const child = copy[key]
    if (
      child !== null &&
      typeof child === 'object' &&
      Object.hasOwn(copy, key)
    ) {
      copy[key] = copyJson(child)
    }
  }
  return copy
}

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
  const solids = new Map<string, Solid>()
  const arrays = new Map<string, KclValueView[]>()
  const operations: ExecOutcome['operations']['map'] = {}
  let artifacts: ExecOutcome['artifactGraph']['map'] | undefined
  let lastYield = performance.now()

  const outcome = await execute((batch) => {
    switch (batch[0]) {
      case 'array': {
        const [, name, items] = batch
        const values = arrays.get(name) ?? []
        for (const item of items) {
          if (isArray(item)) {
            const [originalId, id, artifactId] = item
            const solid = copyJson(solids.get(originalId))
            if (!solid || solid.value.sketch.creatorType !== 'sketch') {
              return Promise.reject(new Error('Missing solid template'))
            }
            solid.value.id = id
            solid.value.artifactId = artifactId
            solid.value.sketch.id = id
            values.push(solid)
          } else {
            if (
              item.type === 'Solid' &&
              item.value.sketch.creatorType === 'sketch' &&
              item.value.sketch.id === item.value.id
            ) {
              solids.set(item.value.originalId, item)
            }
            values.push(item)
          }
        }
        arrays.set(name, values)
        break
      }
      case 'operations': {
        const [, moduleId, items, indices, paths] = batch
        operations[moduleId] ??= []
        const list = operations[moduleId]
        const start = list.length
        // Copy only the compact records. Restoring their paths first would
        // make the general JSON copier walk every repeated AST step.
        for (const item of items) {
          list.push(
            typeof item === 'number' ? copyJson(list[start + item]) : item
          )
        }
        for (let i = 0; i < indices.length; i++) {
          const index = indices[i]
          const op = list[start + i]
          if (index != null && 'nodePath' in op) {
            op.nodePath = copyPath(paths[index])
          }
        }
        break
      }
      case 'artifacts': {
        const [, items, paths] = batch
        artifacts ??= {}
        const code = (range: Range, index: number): CodeRef => ({
          range,
          nodePath: copyPath(paths[index]),
          pathToNode: [],
        })
        for (const item of items) {
          if ('full' in item) {
            const [id, artifact, index] = item.full
            if (index !== null && 'codeRef' in artifact) {
              artifact.codeRef.nodePath = copyPath(paths[index])
            }
            artifacts[id ?? artifact.id] = artifact
          } else if ('constraint' in item) {
            const [id, sketchId, constraintId, constraintType, range, index] =
              item.constraint
            artifacts[id] = {
              type: 'sketchBlockConstraint',
              id,
              sketchId,
              constraintId,
              constraintType,
              codeRef: code(range, index),
            }
          } else if ('segment' in item) {
            const [id, pathId, originalSegId, surfaceId, range, index] =
              item.segment
            artifacts[id] = {
              type: 'segment',
              id,
              pathId,
              ...(originalSegId !== null && { originalSegId }),
              ...(surfaceId !== null && { surfaceId }),
              edgeIds: [],
              codeRef: code(range, index),
              commonSurfaceIds: [],
            }
          } else if ('wall' in item) {
            const [id, segId, sweepId, cmdId, range, index] = item.wall
            artifacts[id] = {
              type: 'wall',
              id,
              segId,
              edgeCutEdgeIds: [],
              sweepId,
              pathIds: [],
              faceCodeRef: code(range, index),
              cmdId,
            }
          } else {
            const [id, subType, sweepId, cmdId, range, index] = item.cap
            artifacts[id] = {
              type: 'cap',
              id,
              subType,
              edgeCutEdgeIds: [],
              sweepId,
              pathIds: [],
              faceCodeRef: code(range, index),
              cmdId,
            }
          }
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
