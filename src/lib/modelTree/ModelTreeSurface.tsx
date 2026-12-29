import type { KclSourceSnapshot } from '@src/lib/kcl/execution/sources'
import { ActionButton } from '@src/components/ActionButton'
import type { Program, VariableMap } from '@src/lang/wasm'
import {
  missingModelMessage,
  propertyChanges,
  readKclModel,
  type SourceChange,
} from '@src/lib/modelTree/kcl'
import { ModelTree } from '@src/lib/modelTree/ModelTree'
import type { Geometry, Item } from '@src/lib/modelTree/model'
import starter from '@src/lib/modelTree/starter.kcl?raw'
import { downloadIfc } from '@src/lib/modelTree/writeIfc'
import { type ReactNode, useMemo, useState } from 'react'

function ModelTreeIntro() {
  const [status, setStatus] = useState('')
  async function copyExample() {
    try {
      await navigator.clipboard.writeText(starter)
      setStatus('Copied KCL')
    } catch {
      setStatus('Select and copy the code below.')
    }
  }
  return (
    <section className="h-full overflow-auto p-4 text-sm">
      <div className="mx-auto grid max-w-xl gap-3">
        <h2 className="m-0 text-base font-semibold">Start an IFC model tree</h2>
        <p className="m-0" role="alert">
          {missingModelMessage} Try this example in a new file, then run it.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <ActionButton
            Element="button"
            type="button"
            variant="primary"
            size="sm"
            onClick={() => void copyExample()}
          >
            Copy example
          </ActionButton>
          <output className="text-xs text-2">{status}</output>
        </div>
        <pre className="m-0 min-w-0 select-text whitespace-pre-wrap break-words rounded-md bg-2 p-3 text-xs">
          <code>{starter}</code>
        </pre>
        <p className="m-0 text-2">
          Select Feed pump and choose <strong>Edit properties</strong> to update
          local literal fields. Edit computed values and imported records in
          KCL.
        </p>
      </div>
    </section>
  )
}

export function ModelTreeSurface({
  source,
  sources,
  current,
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
  sources?: KclSourceSnapshot
  current?: () => boolean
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
  ) : data instanceof Error && data.message === missingModelMessage ? (
    <ModelTreeIntro />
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
      sources={sources}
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
      write={(signal) => downloadIfc(rows, exportGeometry, signal, current)}
      scene={{
        close,
        selectedBodies,
        selectBodies,
      }}
    />
  )
}
