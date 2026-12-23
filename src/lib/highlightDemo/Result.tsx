import { useSignals } from '@preact/signals-react/runtime'
import type { ReactNode } from 'react'
import { SimulationCard } from '@src/lib/zookeeper/simulation/SimulationCard'
import { runs } from './sample.json'
import { step } from './state'

export function DemoResult({ children }: { children: ReactNode }) {
  useSignals()
  if (step.value !== 2) return children
  return (
    <div
      style={{ order: -2 }}
      className="mx-auto w-full max-w-xl overflow-auto px-3 pt-3 text-xs"
    >
      <strong>Flange load · 500 N</strong>{' '}
      <span className="text-2"> · Sample result</span>
      <SimulationCard run={runs[0]} />
    </div>
  )
}
