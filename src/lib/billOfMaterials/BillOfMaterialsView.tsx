import type { ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { parse, resultIsOk } from '@src/lang/wasm'
import { billOfMaterials } from '@src/lib/billOfMaterials/billOfMaterials'
import type { EditorViewProps } from '@src/lib/editors/registry/contract'
import { isErr } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { use, useEffect, useMemo, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import styles from './BillOfMaterials.module.css'

export default function BillOfMaterialsView({
  editor,
  context,
}: EditorViewProps<ReadonlySignal<Promise<ModuleType> | undefined>>) {
  useSignals()
  const promise = context.value
  const wasm = promise && use(promise)
  const code = editor.contents.value
  const source = editor.src.value ?? 'Untitled'
  const bom = useMemo(() => {
    if (!wasm) {
      return null
    }
    const parsed = parse(code, wasm)
    return !isErr(parsed) && resultIsOk(parsed)
      ? billOfMaterials(parsed.program)
      : null
  }, [code, wasm])
  const [printing, setPrinting] = useState(false)
  useEffect(() => {
    if (!printing) {
      return
    }
    const finish = () => setPrinting(false)
    window.addEventListener('afterprint', finish)
    return () => window.removeEventListener('afterprint', finish)
  }, [printing])
  if (!wasm) {
    return <output>Waiting for the KCL parser…</output>
  }
  const contents = (
    <>
      <p className="mb-3 text-2">{source}</p>
      {!bom ? (
        <p>Fix the assembly’s KCL syntax to update the BOM.</p>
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
