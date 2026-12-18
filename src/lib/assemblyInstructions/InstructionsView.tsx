import type { LocalRendererPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import type { ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useState } from 'react'
import { acquireAutomaticExecution } from '@src/lib/executors/automatic'
import type {
  ExecutionResult,
  Executor,
  ExecutorCapability,
} from '@src/lib/executors/registry/contract'
import { GuideReader } from '@src/lib/assemblyInstructions/GuideReader'
import {
  readAssembly,
  type Assembly,
} from '@src/lib/assemblyInstructions/model'
import fsZds from '@src/lib/fs-zds'
import type { ProjectDocumentLinks } from '@src/lib/markdown/projectLinks'
import type { InstructionsResult } from '@src/lib/assemblyInstructions/registry'

export default function InstructionsView({
  active,
  links,
  executor,
  capability,
  preferences,
  result,
}: {
  active: boolean
  preferences: ReadonlySignal<LocalRendererPreferences>
  links: ProjectDocumentLinks
  executor: Executor
  capability: ExecutorCapability
  result: ReadonlySignal<ExecutionResult<InstructionsResult>>
}) {
  useSignals()
  const { data, error } = result.value
  const [loaded, setLoaded] = useState<
    { bytes: Uint8Array; model: Assembly } | undefined
  >()
  const [failure, setFailure] = useState('')
  useEffect(() => {
    if (active) return acquireAutomaticExecution(executor, capability)
  }, [active, executor, capability])
  useEffect(() => {
    if (!data || !active) return
    let current = true,
      model: Assembly | undefined
    setFailure('')
    void readAssembly(data.bytes, data.owners)
      .then((value) => {
        if (!current) {
          value.dispose()
          return
        }
        model = value
        setLoaded({ bytes: data.bytes, model: value })
      })
      .catch((e: unknown) => {
        if (current) setFailure(e instanceof Error ? e.message : String(e))
      })
    return () => {
      current = false
      model?.dispose()
      setLoaded(undefined)
    }
  }, [data, active])
  if (!active) return null
  if (error || failure)
    return (
      <div role="alert" className="p-5">
        {error?.message ?? failure}{' '}
        <button onClick={() => void executor.run(capability)}>Retry</button>
      </div>
    )
  if (!data || !loaded || loaded.bytes !== data.bytes)
    return (
      <div role="status" className="p-5">
        Opening assembly…
      </div>
    )
  const openStep = (name: string) => {
    const path = fsZds.join(fsZds.dirname(data.indexFile), name)
    if (path !== data.file) links.open(path, 'assembly-instructions')
  }
  return (
    <GuideReader
      key={data.file}
      guide={data.guide}
      assembly={loaded.model}
      preferences={preferences}
      initialStep={data.initialStep}
      followLink={(href) => links.follow(data.indexFile, href)}
      openStep={openStep}
    />
  )
}
