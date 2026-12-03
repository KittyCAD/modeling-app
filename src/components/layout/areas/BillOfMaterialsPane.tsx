import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import type { KclManager } from '@src/lang/KclManager'
import { parse, resultIsOk } from '@src/lang/wasm'
import { billOfMaterials } from '@src/lib/billOfMaterials'
import { useSingletons } from '@src/lib/boot'
import type { AreaTypeComponentProps } from '@src/lib/layout'
import { getStringAfterLastSeparator } from '@src/lib/paths'
import { isErr } from '@src/lib/trap'
import { use, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import styles from './BillOfMaterialsPane.module.css'

function useAssemblySource(editor: KclManager) {
  const path = editor.systemDeps.project.value?.default_file || editor.path
  const editingAssembly = path === editor.path
  const [saved, setSaved] = useState<{ path: string; code?: string }>()
  const io = editor.textFileIO
  useEffect(() => {
    if (editingAssembly || !path) {
      return
    }
    let generation = 0
    const read = () => {
      const current = ++generation
      void io.read(path).then(
        (code) => {
          if (current === generation) {
            setSaved({ path, code })
          }
        },
        () => {
          if (current === generation) {
            setSaved({ path })
          }
        }
      )
    }
    const key = crypto.randomUUID()
    io.watch(path, key, read)
    read()
    return () => {
      ++generation
      io.unwatch(path, key)
    }
  }, [path, editingAssembly, io])
  return {
    path,
    code: editingAssembly
      ? editor.codeSignal.value
      : saved?.path === path
        ? saved.code
        : null,
  }
}

export function BillOfMaterialsPane({
  layout,
  onClose,
}: AreaTypeComponentProps) {
  useSignals()
  const { kclManager } = useSingletons()
  const wasm = use(kclManager.wasmInstancePromise)
  const { path, code } = useAssemblySource(kclManager)
  const bom = useMemo(() => {
    if (typeof code !== 'string') {
      return null
    }
    const parsed = parse(code, wasm)
    return !isErr(parsed) && resultIsOk(parsed)
      ? billOfMaterials(parsed.program)
      : null
  }, [code, wasm])
  const total = bom?.parts.reduce((sum, p) => sum + p.quantity, 0) ?? 0

  const project = kclManager.systemDeps.project.value
  const canPrint = Boolean(bom?.parts.length)
  const contents = (
    <>
      <p className="mb-3 text-2">{getStringAfterLastSeparator(path)}</p>
      {!bom ? (
        <p>
          {code === null
            ? 'Reading the assembly…'
            : code === undefined
              ? 'Could not read the assembly file.'
              : 'Fix the assembly’s KCL syntax to update the BOM.'}
        </p>
      ) : (
        <>
          {bom.partial && (
            <p className="mb-3 text-2">
              Partial count. This file uses operations outside the spike’s
              supported imports, clones and patterns.
            </p>
          )}
          {bom.parts.length === 0 ? (
            <p>No whole-file KCL part imports in this file.</p>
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
                        {part.quantity}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-3 text-2">
                {bom.parts.length} {bom.parts.length === 1 ? 'part' : 'parts'} ·{' '}
                {total} {total === 1 ? 'piece' : 'pieces'}
                {bom.partial ? ' counted' : ''}
              </p>
            </>
          )}
        </>
      )}
    </>
  )

  return (
    <LayoutPanel title="Bill of materials" id={`${layout.id}-pane`}>
      <LayoutPanelHeader
        id={layout.id}
        icon="clipboard"
        title="Bill of materials"
        Menu={
          <ActionButton
            Element="button"
            type="button"
            className="text-xs px-2 py-0.5"
            disabled={!canPrint}
            onClick={() => window.print()}
            title="Print or save the bill of materials as a PDF"
          >
            Print BOM
          </ActionButton>
        }
        onClose={onClose}
      />
      <div className="overflow-auto p-3 text-sm">{contents}</div>
      {canPrint &&
        createPortal(
          <article className={styles.printSheet}>
            <h1>Bill of materials</h1>
            {project && <h2>{project.title || project.name}</h2>}
            {contents}
          </article>,
          document.body
        )}
    </LayoutPanel>
  )
}
