import { useMemo, useRef, useState, type ReactNode } from 'react'
import type { VariableMap } from '@src/lang/wasm'
import { readKclModel, type CommentChange } from '@src/lib/ifcSpike/kcl'
import { ModelTree } from '@src/lib/ifcSpike/ModelTree'
import { IfcViewport } from '@src/lib/ifcSpike/IfcViewport'
import type { Geometry } from '@src/lib/ifcSpike/model'
import type { ImportedIfc } from '@src/lib/ifcSpike/readIfc'
import { writeIfc } from '@src/lib/ifcSpike/writeIfc'
import { checkRoundTrip, type Item } from '@src/lib/ifcSpike/model'

export function ModelTreeSurface({
  source,
  variables,
  executionError,
  stale,
  readOnly,
  save,
  exportGeometry,
  selectedBodies,
  selectBodies,
  close,
  children,
}: {
  source: string
  variables?: VariableMap
  executionError?: Error
  stale: boolean
  readOnly: boolean
  save: (change: CommentChange) => Error | undefined
  exportGeometry: (items: Item[]) => Promise<Geometry>
  selectedBodies: Set<string>
  selectBodies: (ids: string[]) => Error | undefined
  close: () => void
  children: (pane: ReactNode, importedScene: ReactNode) => ReactNode
}) {
  const [imported, setImported] = useState<ImportedIfc & { name: string }>()
  const [written, setWritten] = useState<{ file: File; items: Item[] }>()
  const [picked, setPicked] = useState(new Set<string>())
  const [message, setMessage] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const request = useRef(0)
  const data = useMemo(() => {
    if (!variables) return
    try {
      return readKclModel(source, variables)
    } catch (e) {
      return e instanceof Error ? e : new Error(String(e))
    }
  }, [source, variables])
  const items =
    imported?.items ?? (data instanceof Error ? undefined : data?.items)
  const error =
    !imported && (executionError ?? (data instanceof Error ? data : undefined))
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
  return children(
    <>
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
          <button onClick={() => void load(written.file, written.items)}>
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
          readOnly={!!imported || readOnly}
          save={(next) => {
            if (imported || !data || data instanceof Error)
              return new Error('Open the KCL source to edit its metadata.')
            const change = data.edit(next)
            if (change) return save(change)
          }}
          write={
            imported
              ? undefined
              : async () => {
                  const geometry = await exportGeometry(items)
                  const project = items.find((i) => i.kind === 'Project')!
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
            close,
            selectedBodies: imported ? picked : selectedBodies,
            selectBodies: (ids) => {
              if (imported) {
                setPicked(new Set(ids))
                return
              }
              return stale
                ? new Error('Wait for the current scene.')
                : selectBodies(ids)
            },
          }}
        />
      ) : (
        <p className="p-3" role="status">
          Reading model tree…
        </p>
      )}
    </>,
    imported && (
      <IfcViewport
        geometry={imported.geometry}
        selected={picked}
        onPick={(id) => setPicked(new Set([id]))}
      />
    )
  )
}
