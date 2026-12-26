import { useSignals } from '@preact/signals-react/runtime'
import type { KclManager } from '@src/lang/KclManager'
import { parseBillOfMaterials } from '@src/lib/billOfMaterials/billOfMaterials'
import BillOfMaterialsReport from '@src/lib/billOfMaterials/BillOfMaterialsReport'
import type { AreaTypeComponentProps } from '@src/lib/layout/types'
import type { Project } from '@src/lib/project'
import { getProjectDisplayName } from '@src/lib/projectDisplayName'
import { use, useMemo } from 'react'

export default function LegacyBillOfMaterialsPane({
  getSource,
  layout,
  onClose,
}: Pick<AreaTypeComponentProps, 'layout' | 'onClose'> & {
  getSource: () => {
    editor:
      | Pick<KclManager, 'path' | 'codeSignal' | 'wasmInstancePromise'>
      | null
      | undefined
    project?: Project
  }
}) {
  useSignals()
  const { editor, project } = getSource()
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
  return (
    <BillOfMaterialsReport
      layout={layout}
      source={path}
      project={
        project && { path: project.path, title: getProjectDisplayName(project) }
      }
      result={result}
      onClose={onClose}
    />
  )
}
