import { lazy, Suspense } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import type { ReplyContext } from '@src/lib/zookeeper/next/registry/contract'
import type { Run } from '@src/lib/simulation/run'
import { SimulationUpgrade } from '@src/lib/simulation/SimulationUpgrade'
const Card = lazy(() =>
  import('@src/lib/simulation/SimulationCard').then((m) => ({
    default: m.SimulationCard,
  }))
)
export function SimulationResults({
  opening,
  runs,
  upgrade,
  downloads,
}: Omit<ReplyContext, 'results'> & { runs: Run[]; upgrade: boolean }) {
  useSignals()
  const files = useApp().registry.optional(fileOperationsService)

  return (
    <>
      {upgrade && <SimulationUpgrade />}
      {runs.map((run) => (
        <Suspense key={run.directory ?? run.job} fallback="Loading simulation…">
          <Card
            run={run}
            opening={opening}
            files={files}
            attachmentFetches={downloads.states.value}
            onFetchAttachment={downloads.fetch}
          />
        </Suspense>
      ))}
    </>
  )
}
