import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useState } from 'react'
import Loading from '@src/components/Loading'
import type { EditorAreaProps } from '@src/lib/editors/registry/contract'
import { acquireAutomaticExecution } from '@src/lib/executors/automatic'
import type {
  Executor,
  ExecutorCapability,
} from '@src/lib/executors/registry/contract'
import { Grid } from '@src/lib/table/Grid'
import type { TableData } from '@src/lib/table/sheet'
import { useAreaVisibility } from '@src/lib/workspaces/AreaPlacement'
import styles from './TableView.module.css'

type TableContext = {
  executor: Executor
  capability: ExecutorCapability<TableData>
}

export default function TableView({
  active,
  context: { executor, capability },
  editor,
}: EditorAreaProps<TableContext>) {
  useSignals()
  const [selected, select] = useState<string>()
  const visible = useAreaVisibility()
  useEffect(() => {
    if (active && visible)
      return acquireAutomaticExecution(executor, capability)
  }, [active, visible, executor, capability])
  const result = executor.result(capability).value
  if (result.stale && (editor.binary || !result.data)) {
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
  const sheets = result.data?.sheets ?? []
  const sheet = sheets.find(({ name }) => name === selected) ?? sheets[0]
  if (!sheet) {
    return <p className="m-auto p-4 text-sm text-2">This table is empty.</p>
  }
  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      aria-busy={result.stale}
      inert={result.stale}
    >
      {sheet.columnCount ? (
        <Grid key={sheet.name} sheet={sheet} />
      ) : (
        <p className="m-auto p-4 text-sm text-2">This sheet is empty.</p>
      )}
      <div className={styles.footer}>
        {editor.binary && (
          <div role="group" aria-label="Worksheets" className={styles.sheets}>
            {sheets.map(({ name }) => (
              <button
                key={name}
                type="button"
                className="shrink-0 border-r b-4 px-3 py-1.5 hover:bg-3 aria-pressed:bg-2 aria-pressed:text-primary"
                aria-pressed={sheet.name === name}
                onClick={() => select(name)}
              >
                {name}
              </button>
            ))}
          </div>
        )}
        <div className="flex shrink-0 gap-3 px-3 py-1 tabular-nums">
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
    </div>
  )
}
