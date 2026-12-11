import { useSignals } from '@preact/signals-react/runtime'
import type { KclManager } from '@src/lang/KclManager'
import { parseBillOfMaterials } from '@src/lib/billOfMaterials/billOfMaterials'
import BillOfMaterialsReport from '@src/lib/billOfMaterials/BillOfMaterialsReport'
import { use, useMemo } from 'react'

export default function LegacyBillOfMaterialsPane({
  getEditor,
  onClose,
}: {
  getEditor: () =>
    | Pick<KclManager, 'path' | 'codeSignal' | 'wasmInstancePromise'>
    | null
    | undefined
  onClose?: () => void
}) {
  useSignals()
  const editor = getEditor()
  const path = editor?.path
  const isKcl = path?.toLowerCase().endsWith('.kcl')
  const contents = isKcl ? editor?.codeSignal.value : undefined
  const wasm = isKcl && editor ? use(editor.wasmInstancePromise) : undefined
  const result = useMemo(
    () =>
      contents !== undefined && wasm
        ? parseBillOfMaterials(contents, wasm)
        : undefined,
    [contents, wasm]
  )
  if (!isKcl || !path)
    return <p>Open a KCL file to see its bill of materials.</p>
  return (
    <BillOfMaterialsReport source={path} result={result} onClose={onClose} />
  )
}
