import { useMemo, useRef, useState } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { parse, resultIsOk, type Program } from '@src/lang/wasm'
import { defineEditorView } from '@src/lib/editors/views'
import { executionContext } from '@src/lib/executors/context'
import {
  defineExecutorCapability,
  type ExecutorsService,
} from '@src/lib/executors/registry/contract'
import type { ProjectSourcesService } from '@src/lib/projectSession/next/contract'
import {
  createTreeViewer,
  type ViewerDependencies,
} from '@src/lib/ifcSpike/scene'
import { TreeViewport } from '@src/lib/ifcSpike/TreeViewport'
import { ModelTree } from '@src/lib/ifcSpike/ModelTree'
import { propertyChanges, readKclModel } from '@src/lib/ifcSpike/kcl'
import { IfcViewport } from '@src/lib/ifcSpike/IfcViewport'
import type { ImportedIfc } from '@src/lib/ifcSpike/readIfc'
import { writeIfc } from '@src/lib/ifcSpike/writeIfc'
import { checkRoundTrip, type Item } from '@src/lib/ifcSpike/model'

export function createIfcExecutor(
  sources: ProjectSourcesService,
  getExecutors: () => ExecutorsService,
  dependencies: ViewerDependencies
) {
  const capability = defineExecutorCapability({
    id: 'kcl.model-tree',
    matches: ({ languageId }) => languageId === 'kcl',
    revision: sources.revision,
    async execute(contents): Promise<{ program: Program }> {
      const parsed = parse(contents, await dependencies.wasm())
      if (parsed instanceof Error) return Promise.reject(parsed)
      if (!resultIsOk(parsed))
        return Promise.reject(
          new Error(parsed.errors[0]?.message ?? 'Check the KCL syntax.')
        )
      return { program: parsed.program }
    },
  })
  const bind = executionContext(capability, getExecutors, () => true)
  const view = defineEditorView((host) => {
    const tree = bind(host)
    if (tree instanceof Error) return tree
    return {
      ...tree,
      viewer: createTreeViewer(host, tree.executor, dependencies),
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
      const [imported, setImported] = useState<ImportedIfc & { name: string }>()
      const [written, setWritten] = useState<{ file: File; items: Item[] }>()
      const [picked, setPicked] = useState(new Set<string>())
      const [message, setMessage] = useState('')
      const input = useRef<HTMLInputElement>(null)
      const request = useRef(0)
      const data = useMemo(() => {
        if (!state.result) return undefined
        try {
          return readKclModel(state.result.variables)
        } catch (cause) {
          return cause instanceof Error ? cause : new Error(String(cause))
        }
      }, [state.result])
      const items =
        imported?.items ?? (data instanceof Error ? undefined : data)
      const stale =
        result.running ||
        result.stale ||
        state.stale ||
        state.running ||
        !!state.error
      const error = imported
        ? undefined
        : (result.error ??
          state.error ??
          (data instanceof Error ? data : undefined))
      async function load(file: File, expected?: Item[]) {
        const version = ++request.current
        setMessage('Opening ' + file.name + '…')
        try {
          const { openIfc } = await import('@src/lib/ifcSpike/readIfc')
          const decoded = await openIfc(file)
          if (version !== request.current) return
          if (expected) checkRoundTrip(expected, decoded.items)
          setImported({ ...decoded, name: file.name })
          setPicked(new Set())
          setOpen(true)
          setMessage(
            expected
              ? 'Verified all ' + expected.length + ' tags and their hierarchy'
              : ''
          )
        } catch (e) {
          if (version === request.current)
            setMessage(e instanceof Error ? e.message : String(e))
        }
      }
      return (
        <div className="it-workspace">
          {open && (
            <aside aria-label="Model tree pane">
              <div className="it-files">
                <button onClick={() => input.current?.click()}>Open IFC</button>
                <input
                  ref={input}
                  type="file"
                  accept=".ifc"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (file) void load(file)
                  }}
                />
                {written && !imported && (
                  <button
                    onClick={() => void load(written.file, written.items)}
                  >
                    Reopen {written.file.name}
                  </button>
                )}
                {imported && (
                  <button
                    onClick={() => {
                      request.current++
                      setImported(undefined)
                      setMessage('')
                    }}
                  >
                    Back to KCL
                  </button>
                )}
                {imported && <span>{imported.name}</span>}
              </div>
              {message && (
                <p role="status" className="it-file-status">
                  {message}
                </p>
              )}
              {error ? (
                <p className="p-3" role="alert">
                  {error.message}
                </p>
              ) : items ? (
                <ModelTree
                  key={imported ? 'ifc:' + imported.name : 'kcl'}
                  items={items}
                  busy={!imported && stale}
                  readOnly={!!imported || executor.editor.readOnly.value}
                  save={(next) => {
                    if (
                      imported ||
                      !result.data ||
                      stale ||
                      executor.editor.contents.peek() !== result.contents ||
                      executor.editor.readOnly.peek()
                    )
                      return new Error(
                        'Wait for the current KCL before editing.'
                      )
                    const changes = propertyChanges(
                      result.contents,
                      result.data.program,
                      items,
                      next
                    )
                    if (changes.length) executor.editor.dispatch({ changes })
                  }}
                  write={
                    imported
                      ? undefined
                      : async () => {
                          if (
                            stale ||
                            executor.editor.contents.peek() !== result.contents
                          )
                            return Promise.reject(
                              new Error(
                                'Wait for the current model before exporting.'
                              )
                            )
                          const geometry =
                            await viewer.selection.exportGeometry(
                              items.flatMap((i) => (i.body ? [i.body] : [])),
                              result.contents
                            )
                          if (
                            executor.editor.contents.peek() !== result.contents
                          )
                            return Promise.reject(
                              new Error('KCL changed during export.')
                            )
                          const project = items.find(
                            (i) => i.kind === 'Project'
                          )!
                          const file = new File(
                            [writeIfc(items, geometry)],
                            project.tag + '.ifc',
                            { type: 'application/x-step' }
                          )
                          setWritten({ file, items })
                          const url = URL.createObjectURL(file)
                          const link = document.createElement('a')
                          link.href = url
                          link.download = file.name
                          link.click()
                          setTimeout(() => URL.revokeObjectURL(url), 30000)
                          return file.name
                        }
                  }
                  scene={{
                    close: () => setOpen(false),
                    selectedBodies: imported
                      ? picked
                      : viewer.selection.selected.value,
                    selectBodies: (ids) => {
                      if (imported) {
                        setPicked(new Set(ids))
                        return
                      }
                      return stale
                        ? new Error('Wait for the current scene.')
                        : viewer.selection.select(ids)
                    },
                  }}
                />
              ) : (
                <p className="p-3" role="status">
                  Reading model tree…
                </p>
              )}
            </aside>
          )}
          <section className="it-viewport" aria-label="3D scene">
            <div className="h-full w-full" hidden={!!imported}>
              <TreeViewport viewer={viewer} />
            </div>
            {imported && (
              <IfcViewport
                geometry={imported.geometry}
                selected={picked}
                onPick={(id) => setPicked(new Set([id]))}
              />
            )}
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
