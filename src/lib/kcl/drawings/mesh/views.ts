import { useEffect, useRef, useState } from 'react'
import type { Model } from '@src/lib/kcl/drawings/mesh/model'
import type {
  Direction,
  Projection,
  ViewSpec,
} from '@src/lib/kcl/drawings/mesh/project'

export interface View extends ViewSpec {
  id: number
  hatch: boolean
  scale: number
}
export function newView(
  id: number,
  direction: Direction,
  scale: number,
  cut: number | null = null,
  hatch = false
): View {
  return { id, direction, scale, cut, hatch, angle: 28, shade: false }
}
export function projectionKey(v: View) {
  return [v.direction, v.angle, v.cut, v.shade].join(':')
}
export function ratio(n: number) {
  if (n === 1) return '1:1'
  if (n === 0.75) return '3:4'
  if (n === 2 / 3) return '2:3'
  const factor = n > 1 ? n : 1 / n
  const value = Number(factor.toPrecision(4))
  return n > 1 ? value + ':1' : '1:' + value
}
const emptyCache = new Map<string, Projection>()

export function useProjections(model: Model | undefined, views: View[]) {
  const [results, setResults] = useState<{
    model: Model
    cache: Map<string, Projection>
  }>()
  const [error, setError] = useState('')
  const worker = useRef<Worker | null>(null)
  const pending = useRef(new Set<string>())
  const cache = results && results.model === model ? results.cache : emptyCache
  const missing = views.filter((v) => !cache.has(projectionKey(v)))

  useEffect(() => {
    setResults(undefined)
    setError('')
    if (!model) return
    const requests = pending.current
    const current = new Worker(
      new URL('./projection.worker.ts', import.meta.url),
      { type: 'module' }
    )
    current.onmessage = ({
      data,
    }: MessageEvent<{ key: string; drawing: Projection; error?: string }>) => {
      if (worker.current !== current) return
      requests.delete(data.key)
      if (data.error) {
        setError(data.error)
        return
      }
      const result = data.drawing
      setResults((previous) => {
        const next = new Map(previous?.cache)
        next.set(data.key, result)
        return { model, cache: next }
      })
    }
    current.onerror = ({ message }) =>
      setError(message || 'Projection stopped. Try a smaller model.')
    current.postMessage({ model })
    worker.current = current
    return () => {
      worker.current = null
      current.terminate()
      requests.clear()
    }
  }, [model])

  useEffect(() => {
    if (!model || !missing.length || error) return
    const timer = setTimeout(() => {
      for (const spec of missing) {
        const key = projectionKey(spec)
        if (pending.current.has(key)) continue
        pending.current.add(key)
        worker.current?.postMessage({ key, spec })
      }
    }, 55)
    return () => clearTimeout(timer)
  }, [model, missing, error])
  useEffect(() => {
    if (!model || cache.size <= 28) return
    const active = new Set(views.map(projectionKey))
    setResults({
      model,
      cache: new Map([...cache].filter(([key]) => active.has(key))),
    })
  }, [cache, views, model])
  return { cache, busy: Boolean(model && missing.length), error }
}
export function placed(view: View, cache: Map<string, Projection>) {
  const d = cache.get(projectionKey(view))
  return {
    ...view,
    d,
    w: (d?.width ?? 0) * view.scale,
    h: (d?.height ?? 0) * view.scale,
  }
}
export type Placed = ReturnType<typeof placed>
