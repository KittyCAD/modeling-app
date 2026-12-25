import {
  readVisibleSolids,
  type SolidModel,
  type SolidSource,
} from '@src/lib/kcl/scene/solidMeshes'
import { useEffect, useState } from 'react'

type Result = {
  source: SolidSource
  progress?: string
  error?: string
  model?: SolidModel
}

export function useSolidModel(source?: SolidSource) {
  const [_attempt, setAttempt] = useState(0)
  const [state, setState] = useState<Result>()
  useEffect(() => {
    if (!source) {
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    function show(next: Result) {
      if (!signal.aborted) {
        setState(next)
      }
    }
    show({ source, progress: 'Reading visible solids…' })
    void readVisibleSolids(source, signal, (progress) =>
      show({ source, progress })
    ).then(
      (model) => {
        if (source.current()) {
          show({ source, model })
        }
      },
      (err: unknown) =>
        show({
          source,
          error:
            err instanceof Error
              ? err.message
              : 'Could not load the active model.',
        })
    )
    return () => controller.abort()
  }, [source])
  const current = source && state?.source === source ? state : undefined
  return {
    model: current?.model,
    error: current?.error,
    progress: current?.progress,
    retry: () => setAttempt((n) => n + 1),
  }
}
