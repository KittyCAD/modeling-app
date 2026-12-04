import { signal, type ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import type { ComponentType } from 'react'
import { isArray } from '@src/lib/utils'
import type { EditorViewInstance } from '@src/lib/editors/registry/contract'
import { defineEditorView } from '@src/lib/editors/views'
import { ROOT_MODULE_ID } from '@src/lang/wasm'
import {
  buildOperationTree,
  getOperationTreeNodeKey,
  isOperationTreeBranch,
  type OperationTreeNode,
} from '@src/lib/featureTree/featureTreeOperationTree'
import { getOperationLabel } from '@src/lib/operations'
import type { ModelingFeatureTreeExecution } from '@src/lib/featureTree/modelingExecution'

export interface ModelingFeatureTreeSurface {
  execution: ModelingFeatureTreeExecution
  tree: ReadonlySignal<
    | ComponentType<{
        execution: ModelingFeatureTreeExecution
        browser?: boolean
      }>
    | undefined
  >
}

interface FeatureTreeEditorContext {
  surface: ReadonlySignal<ModelingFeatureTreeSurface | undefined>
  openModeling?: () => void
}

function ReferenceNode({ node }: { node: OperationTreeNode }) {
  if (isArray(node))
    return (
      <li>
        <ul className="ml-3">
          {node
            .filter((item) => item.type !== 'GroupEnd')
            .map((item, index) => (
              <ReferenceNode
                key={getOperationTreeNodeKey(item, index)}
                node={item}
              />
            ))}
        </ul>
      </li>
    )
  if (isOperationTreeBranch(node))
    return (
      <li>
        <details open>
          <summary>{getOperationLabel(node.parent)}</summary>
          <ul className="ml-3">
            {node.children.map((child, index) => (
              <ReferenceNode
                key={getOperationTreeNodeKey(child, index)}
                node={child}
              />
            ))}
          </ul>
        </details>
      </li>
    )
  return node.type === 'GroupEnd' ? null : <li>{getOperationLabel(node)}</li>
}

export function FeatureTreeEditorView({
  context,
}: {
  context: FeatureTreeEditorContext
}) {
  useSignals()
  const surface = context.surface.value
  const Tree = surface?.tree.value
  if (surface && Tree)
    return (
      <div className="relative flex min-h-0 min-w-0 flex-1">
        <Tree execution={surface.execution} />
      </div>
    )

  const state = surface?.execution.value
  const operations = state?.displayed?.result.operations
  const tree = operations ? buildOperationTree(operations, ROOT_MODULE_ID) : []
  return (
    <section
      aria-label="Feature Tree"
      className="min-h-0 min-w-0 flex-1 overflow-auto p-3"
    >
      {state?.error && (
        <p role="status" className="mb-2 text-sm">
          {state.error.message}
        </p>
      )}
      {state?.running && (
        <p role="status" className="mb-2 text-sm">
          Updating feature tree…
        </p>
      )}
      {tree.length > 0 && (
        <>
          <p className="mb-2 text-sm">Last executed Feature Tree (read-only)</p>
          <ul className="mb-2">
            {tree.map((node, index) => (
              <ReferenceNode
                key={getOperationTreeNodeKey(node, index)}
                node={node}
              />
            ))}
          </ul>
        </>
      )}
      {context.openModeling && (
        <button type="button" onClick={context.openModeling}>
          Open Modeling
        </button>
      )}
    </section>
  )
}

/** A tab's modes share the Modeling instance retained by that tab. */
export function createFeatureTreeEditorMode(
  openModeling: (instance: EditorViewInstance) => void
) {
  const owners = new WeakMap<EditorViewInstance, ReturnType<typeof newSlot>>()
  function newSlot() {
    return signal<ModelingFeatureTreeSurface | undefined>(undefined)
  }
  function slot(instance: EditorViewInstance) {
    const existing = owners.get(instance)
    if (existing) return existing
    const created = newSlot()
    owners.set(instance, created)
    return created
  }
  return {
    view: defineEditorView(({ instance }) => ({
      surface: slot(instance),
      openModeling: () => openModeling(instance),
    }))({
      id: 'kcl.feature-tree',
      label: 'Feature Tree',
      matches: ({ languageId }) => languageId === 'kcl',
      priority: -130,
      Component: FeatureTreeEditorView,
    }),
    attach: (
      instance: EditorViewInstance,
      surface: ModelingFeatureTreeSurface
    ) => {
      const active = slot(instance)
      active.value = surface
      return () => {
        if (active.peek() === surface) active.value = undefined
      }
    },
  }
}
