import type { Program, VariableMap } from '@src/lang/wasm'
import {
  propertyChanges,
  readKclModel,
  type SourceChange,
} from '@src/lib/modelTree/kcl'
import { ModelTree } from '@src/lib/modelTree/ModelTree'
import type { Geometry, Item } from '@src/lib/modelTree/model'
import { downloadIfc } from '@src/lib/modelTree/writeIfc'
import { type ReactNode, useMemo } from 'react'

export function ModelTreeSurface({
  source,
  program,
  variables,
  items,
  connection,
  executionError,
  stale,
  needsRender,
  readOnly,
  save,
  exportGeometry,
  selectedBodies,
  selectBodies,
  close,
}: {
  program?: Program
  source: string
  variables?: VariableMap
  items?: Item[]
  connection?: ReactNode
  executionError?: Error
  stale: boolean
  needsRender?: boolean
  readOnly: boolean
  save: (changes: SourceChange[]) => Error | undefined
  exportGeometry: (items: Item[], signal: AbortSignal) => Promise<Geometry>
  selectedBodies?: Set<string>
  selectBodies?: (ids: string[]) => Error | undefined
  close?: () => void
}) {
  const data = useMemo(() => {
    if (executionError) {
      return executionError
    }
    if (!variables) {
      return items
    }
    try {
      return readKclModel(variables)
    } catch (e) {
      return e instanceof Error ? e : new Error(String(e))
    }
  }, [variables, executionError, items])
  const notice = connection ? (
    <div className="relative h-full w-full">{connection}</div>
  ) : data instanceof Error ? (
    <p className="p-3" role="alert">
      {data.message}
    </p>
  ) : (
    <output className="block p-3">Reading model tree…</output>
  )
  const rows = !connection && data && !(data instanceof Error) ? data : []
  return (
    <ModelTree
      items={rows}
      notice={notice}
      busy={stale}
      needsRender={needsRender}
      readOnly={readOnly}
      save={(next, propertyKeys) => {
        if (!program || stale) {
          return new Error('Wait for the current KCL before editing.')
        }
        const changes = propertyChanges(
          source,
          program,
          rows,
          next,
          propertyKeys
        )
        if (changes.length) {
          return save(changes)
        }
      }}
      write={(signal) => downloadIfc(rows, exportGeometry, signal)}
      scene={{
        close,
        selectedBodies,
        selectBodies,
      }}
    />
  )
}
