import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useRef, useState } from 'react'
import type { Inspector } from '@src/lib/kcl/dfm/inspection'
import { createScene } from '@src/lib/kcl/dfm/scene'
import { FeatureDetection } from '@src/lib/kcl/dfm/FeatureDetection'

export function DfmView({
  context,
}: {
  context: { inspector: Inspector; action: string }
}) {
  useSignals()
  const { inspector, action } = context
  const data = inspector.result.value
  const busy = inspector.busy.value
  const host = useRef<HTMLDivElement>(null)
  const scene = useRef<ReturnType<typeof createScene> | undefined>(undefined)
  const [failure, setFailure] = useState('')
  const missing = data?.faces.filter((face) => !face.mesh) ?? []
  useEffect(() => {
    if (!host.current || !data || data.faces.some((face) => !face.mesh)) return
    try {
      setFailure('')
      const current = createScene(host.current, data, inspector)
      scene.current = current
      return () => {
        current.dispose()
        scene.current = undefined
      }
    } catch (error) {
      setFailure(String(error))
    }
  }, [data, inspector])
  return (
    <div className="flex h-full min-h-0 w-full flex-col text-sm">
      <header className="flex flex-wrap items-center gap-3 border-b b-4 p-2">
        <strong>DfM</strong>
        {data && data.count > 1 && (
          <select
            aria-label="B-rep"
            className="bg-transparent"
            value={data.index}
            disabled={busy}
            onChange={(e) => void inspector.body(Number(e.target.value))}
          >
            {Array.from({ length: data.count }, (_, id) => (
              <option key={id} value={id}>
                B-rep {id}
              </option>
            ))}
          </select>
        )}
        {data && (
          <button type="button" onClick={() => scene.current?.fit()}>
            Fit
          </button>
        )}
        {inspector.stale.value && (
          <span role="status">Source changed · Results are stale</span>
        )}
        <button
          type="button"
          className="ml-auto rounded bg-primary px-3 py-1 text-white"
          disabled={busy}
          onClick={() => void inspector.reload()}
        >
          {busy ? 'Analyzing…' : action}
        </button>
      </header>
      {inspector.error.value && (
        <p className="p-3" role="alert">
          {inspector.error.value}
          {data ? ' Showing previous results.' : ''}
        </p>
      )}
      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          <div ref={host} className="absolute inset-0 overflow-hidden" />
          {missing.length > 0 ? (
            <p role="alert" className="p-3">
              Cannot display {missing.length} faces. {missing[0].error}
            </p>
          ) : failure ? (
            <p role="alert">{failure}</p>
          ) : !data && !busy && !inspector.error.value ? (
            <p className="p-4">
              Select Analyze to inspect the current model for holes.
            </p>
          ) : null}
        </div>
        <FeatureDetection inspector={inspector} />
      </div>
    </div>
  )
}
