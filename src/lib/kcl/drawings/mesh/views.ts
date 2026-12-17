import { useEffect, useRef, useState } from 'react'
import type { Model } from '@src/lib/kcl/drawings/mesh/model'
import type {
  Direction,
  Projection,
  ViewSpec,
} from '@src/lib/kcl/drawings/mesh/project'

export interface Paper {
  name: string
  page: string
  width: number
  height: number
}
export interface View extends ViewSpec {
  id: number
  hidden: boolean
  hatch: boolean
  scale: number | null
  x: number
  y: number
  note: string
}
export function newView(
  id: number,
  direction: Direction,
  section = false
): View {
  return {
    id,
    direction,
    cut: section ? 50 : null,
    shade: direction === 'Isometric',
    angle: 28,
    hidden: false,
    hatch: true,
    scale: null,
    x: 0.5,
    y: 0.5,
    note: '',
  }
}
export function startViews() {
  return [
    newView(0, 'Front'),
    newView(1, 'Isometric'),
    newView(2, 'Top'),
    newView(3, 'Right', true),
  ]
}
export function layout(views: View[], paper: Paper) {
  const cols = Math.ceil(
    Math.sqrt(views.length * (paper.width < paper.height ? 0.65 : 1))
  )
  const rows = Math.ceil(views.length / cols)
  const cellW = (paper.width - 22) / cols,
    cellH = (paper.height - 49) / rows
  return {
    cellW,
    cellH,
    views: views.map((v, i) => ({
      ...v,
      x:
        (11 +
          ((i % cols) +
            0.5 +
            (cols -
              Math.min(cols, views.length - Math.floor(i / cols) * cols)) /
              2) *
            cellW) /
        paper.width,
      y: (11 + (Math.floor(i / cols) + 0.5) * cellH - 3) / paper.height,
      scale: null,
    })),
  }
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
export type Result = Omit<Projection, 'shade'> & { image?: string }
function renderShade({ shade, ...result }: Projection): Result {
  if (!shade) return result
  const canvas = document.createElement('canvas')
  canvas.width = shade.width
  canvas.height = shade.height
  canvas
    .getContext('2d')
    ?.putImageData(new ImageData(shade.pixels, shade.width, shade.height), 0, 0)
  return { ...result, image: canvas.toDataURL() }
}
const emptyCache = new Map<string, Result>()

export function useProjections(model: Model | undefined, views: View[]) {
  const [results, setResults] = useState<{
    model: Model
    cache: Map<string, Result>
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
      const result = renderShade(data.drawing)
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
export function arrange(
  views: View[],
  paper: Paper,
  cache: Map<string, Result>
) {
  const { cellW, cellH } = layout(views, paper)
  const fit = views.map((v) => {
    const d = cache.get(projectionKey(v))
    if (!d) return Infinity
    return Math.min(
      (cellW - 31) / (d.width || 1),
      (cellH - 21) / (d.height || 1)
    )
  })
  const preferred = [
    0.00001,
    0.00002,
    0.00005,
    0.0001,
    0.0002,
    0.0005,
    0.001,
    0.002,
    0.005,
    0.01,
    0.02,
    0.025,
    0.05,
    0.1,
    0.125,
    0.2,
    0.25,
    1 / 3,
    0.4,
    0.5,
    2 / 3,
    0.75,
    1,
    1.25,
    1.5,
    2,
    2.5,
    3,
    4,
    5,
    8,
    10,
    15,
    20,
    25,
    40,
    50,
    100,
    200,
    500,
    1000,
  ]
  return views.map((v, i) => {
    const d = cache.get(projectionKey(v))
    const limit = Math.min(
      ...fit.filter(
        (_, j) => views[j].direction !== 'Isometric' && views[j].scale === null
      ),
      fit[i]
    )
    const auto =
      preferred.findLast(
        (value) => value <= limit * (v.direction === 'Isometric' ? 1.03 : 1)
      ) ?? Math.max(0.0000001, limit * 0.95)
    const scale = v.scale ?? auto
    return {
      ...v,
      d,
      scale,
      auto,
      cx: v.x * paper.width,
      cy: v.y * paper.height,
      w: (d?.width ?? 0) * scale,
      h: (d?.height ?? 0) * scale,
    }
  })
}
export type Placed = ReturnType<typeof arrange>[number]
export function label(v: View, views: View[]) {
  const index = views
    .filter((a) => a.cut !== null)
    .findIndex((a) => a.id === v.id)
  const c = String.fromCharCode(65 + index)
  return v.cut !== null ? 'Section ' + c + '–' + c : v.direction
}
