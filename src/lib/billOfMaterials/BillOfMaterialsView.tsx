import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import type { BillOfMaterialsCapability } from '@src/lib/billOfMaterials/executor'
import { acquireAutomaticExecution } from '@src/lib/executors/automatic'
import type { Executor } from '@src/lib/executors/registry/contract'
import { useEffect, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import styles from './BillOfMaterials.module.css'

export default function BillOfMaterialsView({
  active,
  executor,
  capability,
}: {
  active: boolean
  executor: Executor
  capability: BillOfMaterialsCapability
}) {
  useSignals()
  useEffect(() => {
    if (active)
      return acquireAutomaticExecution(executor, capability, () =>
        Boolean(capability.revision.value)
      )
  }, [active, executor, capability])
  const result = executor.result(capability).value
  const bom = result.data
  const source = result.input?.src || 'Untitled'
  const [printing, setPrinting] = useState(false)
  useEffect(() => {
    if (!printing) {
      return
    }
    const finish = () => setPrinting(false)
    window.addEventListener('afterprint', finish)
    return () => window.removeEventListener('afterprint', finish)
  }, [printing])
  if (result.stale) return <output>Preparing bill of materials…</output>
  const contents = (
    <>
      <p className="mb-3 text-2">{source}</p>
      {!bom ? (
        <p role="alert">{result.error?.message}</p>
      ) : (
        <>
          {bom.total === null && (
            <p className="mb-3 text-2">
              <strong>Partial BOM.</strong> Some parts or quantities could not
              be determined from this file.
            </p>
          )}
          {bom.parts.length === 0 ? (
            <p>
              {bom.total === null
                ? 'No parts could be identified.'
                : 'No whole-file KCL part imports in this file.'}
            </p>
          ) : (
            <>
              <table
                className="w-full border-collapse text-left"
                aria-label="Imported parts"
              >
                <thead>
                  <tr className="border-b b-4 text-2">
                    <th className="pb-2 font-medium">Part</th>
                    <th className="pb-2 text-right font-medium">Qty</th>
                  </tr>
                </thead>
                <tbody>
                  {bom.parts.map((part) => (
                    <tr key={part.file} className="border-b b-4">
                      <td className="py-2">
                        <span className="block first-letter:uppercase">
                          {part.name}
                        </span>
                        <span className="text-xs text-2 break-all">
                          {part.file}
                        </span>
                      </td>
                      <td className="text-right align-middle tabular-nums">
                        {part.quantity ?? 'Unknown'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {bom.total !== null && (
                <p className="mt-3 text-2">
                  {bom.parts.length} {bom.parts.length === 1 ? 'part' : 'parts'}{' '}
                  · {bom.total} {bom.total === 1 ? 'piece' : 'pieces'}
                </p>
              )}
            </>
          )}
        </>
      )}
    </>
  )

  return (
    <section
      aria-label="Bill of materials"
      className="min-w-0 flex-1 overflow-auto p-5 text-sm"
    >
      <div className="mx-auto max-w-3xl">
        <header className="mb-3 flex items-center justify-between gap-3">
          <h1 className="text-lg font-semibold">Bill of materials</h1>
          <ActionButton
            Element="button"
            type="button"
            className="text-xs px-2 py-1"
            disabled={!bom?.parts.length}
            onClick={() => {
              flushSync(() => setPrinting(true))
              window.print()
            }}
            title="Print or save the bill of materials as a PDF"
          >
            Print BOM
          </ActionButton>
        </header>
        {contents}
      </div>
      {printing &&
        createPortal(
          <article className={styles.printSheet}>
            <h1>Bill of materials</h1>
            {contents}
          </article>,
          document.body
        )}
    </section>
  )
}
