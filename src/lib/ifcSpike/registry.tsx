import { useState } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { defineEditorView } from '@src/lib/editors/views'
import { executionContext } from '@src/lib/executors/context'
import type {
  ExecutorsService,
  ExecutorCapability,
} from '@src/lib/executors/registry/contract'
import type { ReadonlySignal } from '@preact/signals-core'
import type { Editor } from '@src/lib/editors/registry/contract'
import {
  createKclExecution,
  type KclSourceLoader,
} from '@src/lib/kcl/execution/executor'
import {
  createTreeViewer,
  type ViewerDependencies,
} from '@src/lib/ifcSpike/scene'
import { TreeViewport } from '@src/lib/ifcSpike/TreeViewport'
import { ModelTreeSurface } from '@src/lib/ifcSpike/ModelTreeSurface'

export function createIfcExecutor(
  getExecutors: () => ExecutorsService,
  dependencies: ViewerDependencies & {
    captureSources: KclSourceLoader
    revision: ReadonlySignal<unknown>
    attachRender: (
      editor: Editor,
      render: () => Promise<void>,
      capability: ExecutorCapability
    ) => () => void
  }
) {
  const { capability } = createKclExecution(
    dependencies.captureSources,
    dependencies.revision,
    'kcl.model-tree'
  )
  const bind = executionContext(capability, getExecutors)
  const view = defineEditorView((host) => {
    const tree = bind(host)
    if (tree instanceof Error) return tree
    host.onDispose(
      dependencies.attachRender(
        host.editor,
        () => tree.executor.run(capability),
        capability
      )
    )
    return {
      ...tree,
      viewer: createTreeViewer(host, tree.executor, capability, dependencies),
    }
  })({
    id: capability.id,
    label: 'Model Tree',
    priority: -100,
    matches: capability.matches,
    Component: function TreeWorkspace({ context }) {
      useSignals()
      const { viewer, executor } = context
      const result = context.result.value
      const state = viewer.execution.state.value
      const [open, setOpen] = useState(true)
      const stale = state.running || state.stale || !!state.error
      const current = () => {
        const live = viewer.execution.state.peek()
        return (
          !live.running &&
          !live.stale &&
          !live.error &&
          live.result === state.result &&
          context.result.peek().input === result.input &&
          executor.editor.contents.peek() === result.contents
        )
      }
      return (
        <div className="it-workspace">
          {open && (
            <aside aria-label="Model tree pane">
              <ModelTreeSurface
                source={result.contents}
                program={
                  viewer.session.resource.value?.runtime.ast.value ?? undefined
                }
                variables={state.result?.variables}
                executionError={result.error ?? state.error}
                stale={stale}
                readOnly={executor.editor.readOnly.value}
                save={(change) => {
                  if (!current() || executor.editor.readOnly.peek())
                    return new Error('Wait for the current KCL before editing.')
                  executor.editor.dispatch({ changes: change })
                }}
                exportGeometry={async (items) => {
                  if (!current())
                    return Promise.reject(
                      new Error('Wait for the current model before exporting.')
                    )
                  const geometry = await viewer.selection.exportGeometry(
                    items.flatMap((i) => (i.body ? [i.body] : [])),
                    result.contents
                  )
                  if (!current())
                    return Promise.reject(
                      new Error('KCL changed during export.')
                    )
                  return geometry
                }}
                selectedBodies={viewer.selection.selected.value}
                selectBodies={(ids) => viewer.selection.select(ids)}
                close={() => setOpen(false)}
              />
            </aside>
          )}
          <section className="it-viewport" aria-label="3D scene">
            <TreeViewport viewer={viewer} />
            {!open && (
              <button className="it-pane-toggle" onClick={() => setOpen(true)}>
                Model Tree
              </button>
            )}
          </section>
        </div>
      )
    },
  })
  return { capability, view }
}
