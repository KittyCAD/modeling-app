import { useSignals } from '@preact/signals-react/runtime'
import BillOfMaterialsReport from '@src/lib/billOfMaterials/BillOfMaterialsReport'
import type { BillOfMaterialsCapability } from '@src/lib/billOfMaterials/executor'
import { acquireAutomaticExecution } from '@src/lib/executors/automatic'
import type { Executor } from '@src/lib/executors/registry/contract'
import { useEffect } from 'react'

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
  if (result.stale) return <output>Preparing bill of materials…</output>
  return (
    <BillOfMaterialsReport
      source={result.input?.src || 'Untitled'}
      result={result.error ?? result.data}
    />
  )
}
