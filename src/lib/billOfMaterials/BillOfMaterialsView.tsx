import { useSignals } from '@preact/signals-react/runtime'
import BillOfMaterialsReport from '@src/lib/billOfMaterials/BillOfMaterialsReport'
import type { BillOfMaterialsCapability } from '@src/lib/billOfMaterials/executor'
import { acquireAutomaticExecution } from '@src/lib/executors/automatic'
import type { Executor } from '@src/lib/executors/registry/contract'
import type { Project } from '@src/lib/projectSession/next/types'
import { useAreaVisibility } from '@src/lib/workspaces/AreaPlacement'
import { useEffect } from 'react'

export default function BillOfMaterialsView({
  active,
  executor,
  getProject,
  hasErrors,
  capability,
}: {
  active: boolean
  executor: Executor
  getProject: () => Project | undefined
  hasErrors: () => boolean
  capability: BillOfMaterialsCapability
}) {
  useSignals()
  const visible = useAreaVisibility()
  useEffect(() => {
    if (active && visible)
      return acquireAutomaticExecution(executor, capability, () =>
        Boolean(capability.revision.value)
      )
  }, [active, visible, executor, capability])
  const result = executor.result(capability).value
  if (result.stale) return <output>Preparing bill of materials…</output>
  const project = getProject()
  return (
    <BillOfMaterialsReport
      source={result.input?.src}
      project={
        project && {
          path: project.contents.path,
          title: project.metadata.title,
        }
      }
      result={
        result.error ??
        (hasErrors()
          ? new Error('Fix the KCL errors to update the bill of materials.')
          : result.data)
      }
    />
  )
}
