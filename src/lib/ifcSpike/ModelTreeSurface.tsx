import { useMemo } from 'react'
import type { VariableMap } from '@src/lang/wasm'
import { readKclModel, type CommentChange } from '@src/lib/ifcSpike/kcl'
import { ModelTree } from '@src/lib/ifcSpike/ModelTree'
import type { Geometry, Item } from '@src/lib/ifcSpike/model'
import { writeIfc } from '@src/lib/ifcSpike/writeIfc'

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
}) {
  const data = useMemo(() => {
    if (executionError) return executionError
    if (!variables) return
    try {
      return readKclModel(source, variables)
    } catch (e) {
      return e instanceof Error ? e : new Error(String(e))
    }
  }, [source, variables, executionError])
  if (data instanceof Error)
    return (
      <p className="p-3" role="alert">
        {data.message}
      </p>
    )
  if (!data)
    return (
      <p className="p-3" role="status">
        Reading model tree…
      </p>
    )
  const { items } = data
  return (
    <ModelTree
      items={items}
      busy={stale}
      readOnly={readOnly}
      save={(next) => {
        const change = data.edit(next)
        if (change) return save(change)
      }}
      write={async () => {
        const geometry = await exportGeometry(items)
        const project = items.find((i) => i.kind === 'Project')!
        const name = project.tag + '.ifc'
        const file = new Blob([writeIfc(items, geometry)], {
          type: 'application/x-step',
        })
        const url = URL.createObjectURL(file)
        const link = document.createElement('a')
        link.href = url
        link.download = name
        link.click()
        setTimeout(() => URL.revokeObjectURL(url), 30000)
        return name
      }}
      scene={{
        close,
        selectedBodies,
        selectBodies: (ids) =>
          stale ? new Error('Wait for the current scene.') : selectBodies(ids),
      }}
    />
  )
}
