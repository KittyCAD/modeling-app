import { useSignals } from '@preact/signals-react/runtime'
import { useEffect } from 'react'
import Loading from '@src/components/Loading'
import type { EditorAreaProps } from '@src/lib/editors/registry/contract'
import { acquireAutomaticExecution } from '@src/lib/executors/automatic'
import type { Executor } from '@src/lib/executors/registry/contract'
import { csvPreview } from '@src/lib/table/executor'
import { Grid } from '@src/lib/table/Grid'
import { useAreaVisibility } from '@src/lib/workspaces/AreaPlacement'

export default function TableView({
  active,
  context: { executor },
}: EditorAreaProps<{ executor: Executor }>) {
  useSignals()
  const visible = useAreaVisibility()
  useEffect(() => {
    if (active && visible)
      return acquireAutomaticExecution(executor, csvPreview)
  }, [active, visible, executor])
  const result = executor.result(csvPreview).value
  if (result.stale && !result.data) {
    return (
      <div role="status" className="m-auto">
        <Loading isDummy>Loading table...</Loading>
      </div>
    )
  }
  if (result.error) {
    return (
      <p role="alert" className="m-auto p-4 text-center text-sm text-2">
        {result.error.message}
      </p>
    )
  }
  const sheet = result.data?.sheets[0]
  if (!sheet?.columnCount) {
    return <p className="m-auto p-4 text-sm text-2">This table is empty.</p>
  }
  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      aria-busy={result.stale}
      inert={result.stale}
    >
      <Grid sheet={sheet} />
      <div className="flex shrink-0 gap-3 border-t b-4 px-3 py-1 text-xs text-2 tabular-nums">
        <span>
          {sheet.rows.length.toLocaleString()}{' '}
          {sheet.rows.length === 1 ? 'row' : 'rows'}
        </span>
        <span>
          {sheet.columnCount.toLocaleString()}{' '}
          {sheet.columnCount === 1 ? 'column' : 'columns'}
        </span>
      </div>
    </div>
  )
}
