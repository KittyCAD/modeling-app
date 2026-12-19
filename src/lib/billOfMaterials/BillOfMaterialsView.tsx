import { useSignals } from '@preact/signals-react/runtime'
import BillOfMaterialsReport from '@src/lib/billOfMaterials/BillOfMaterialsReport'
import type { BillOfMaterialsCapability } from '@src/lib/billOfMaterials/executor'
import { acquireAutomaticExecution } from '@src/lib/executors/automatic'
import type { Executor } from '@src/lib/executors/registry/contract'
import type { Project } from '@src/lib/projectSession/next/types'
import { useEffect } from 'react'

export default function BillOfMaterialsView({
  active,
  executor,
  getProject,
  capability,
}: {
  active: boolean
  executor: Executor
  getProject: () => Project | undefined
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
      result={result.error ?? result.data}
    />
  )
}
