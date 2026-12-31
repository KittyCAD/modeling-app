import { useEffect, useRef, type PointerEvent } from 'react'
import { isArray, isRecord } from '@src/lib/utils'

type Shape = {
  id: string
  path: string
  accent: number
  selected: boolean
  label?: string
}
type Scene = {
  label: string
  width: number
  height: number
  zoom: number
  shapes: Shape[]
}
type Gesture = { id: string; dx: number; dy: number }
const invalid = () =>
  new Error('Invalid drawing. Use bounded polygons and unique shape IDs.')
function coordinate(n: unknown): n is number {
  return typeof n === 'number' && Math.abs(n) <= 10000
}
function text(s: unknown): s is string {
  return typeof s === 'string' && s.length <= 128 && !!s.trim()
}

/** Parse before mounting. Only numeric coordinates can enter SVG path data.
 * No markup, paint URLs, DOM IDs or arbitrary guest attributes cross here. */
export function parseDrawing(value: unknown): Scene | Error {
  if (!isRecord(value)) return invalid()
  const { width, height, label, zoom = 1, shapes } = value
  if (
    !text(label) ||
    !coordinate(width) ||
    width < 1 ||
    !coordinate(height) ||
    height < 1 ||
    !coordinate(zoom) ||
    zoom < 1 ||
    zoom > 4 ||
    !isArray(shapes) ||
    shapes.length > 256
  )
    return invalid()
  const ids = new Set<string>()
  let remaining = 8000
  const parsed: Shape[] = []
  for (const shape of shapes) {
    if (!isRecord(shape)) return invalid()
    const { id, loops, accent, selected = false, label } = shape
    if (
      !text(id) ||
      ids.has(id) ||
      !isArray(loops) ||
      !loops.length ||
      !coordinate(accent) ||
      !Number.isInteger(accent) ||
      accent < 0 ||
      accent > 5 ||
      typeof selected !== 'boolean' ||
      (label !== undefined && !text(label))
    )
      return invalid()
    ids.add(id)
    let path = ''
    for (const loop of loops) {
      if (!isArray(loop) || loop.length < 3 || loop.length > remaining)
        return invalid()
      remaining -= loop.length
      path += 'M'
      for (const point of loop) {
        if (
          !isArray(point) ||
          point.length !== 2 ||
          !coordinate(point[0]) ||
          !coordinate(point[1])
        )
          return invalid()
        path += point[0] + ',' + point[1] + ' '
      }
      path += 'Z'
    }
    parsed.push({ id, path, accent, selected, label })
  }
  return { width, height, label, zoom, shapes: parsed }
}

function position(e: PointerEvent<SVGPathElement>) {
  const transform = e.currentTarget.ownerSVGElement?.getScreenCTM()
  return (
    transform &&
    new DOMPoint(e.clientX, e.clientY).matrixTransform(transform.inverse())
  )
}

export function Drawing({
  drawing,
  onGesture,
  onFrame,
}: {
  drawing: Scene
  onFrame?: () => void
  onGesture: (event: Gesture) => void
}) {
  // Schedule at most one step per mounted scene. A stalled guest cannot queue frames.
  useEffect(() => {
    if (!onFrame) return
    const timer = setTimeout(onFrame, 600)
    return () => clearTimeout(timer)
  }, [onFrame])
  const drag = useRef<{
    start: DOMPoint
    pointer: number
    shape: Shape
  } | null>(null)
  const { width, height, shapes, zoom, label } = drawing
  function delta(e: PointerEvent<SVGPathElement>, shape: Shape) {
    const active = drag.current
    if (!active || active.pointer !== e.pointerId || active.shape !== shape)
      return
    const point = position(e)
    if (!point) return
    const dx = point.x - active.start.x,
      dy = point.y - active.start.y
    if (coordinate(dx) && coordinate(dy)) return { id: shape.id, dx, dy }
  }
  return (
    <div style={{ flex: 1, overflow: 'auto', minHeight: 160 }}>
      <div style={{ width: zoom * 100 + '%', height: zoom * 100 + '%' }}>
        <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
          <rect
            width={width}
            height={height}
            fill="var(--control)"
            stroke="var(--line)"
          />
          {shapes.map((shape) => (
            <path
              key={shape.id}
              d={shape.path}
              fillRule="evenodd"
              fill={`var(--accent-${shape.accent})`}
              fillOpacity={shape.selected ? 0.65 : 0.25}
              stroke={
                shape.selected ? 'var(--ink)' : `var(--accent-${shape.accent})`
              }
              vectorEffect="non-scaling-stroke"
              strokeWidth={shape.selected ? 2 : 1}
              onPointerDown={(e) => {
                if (!e.isPrimary || e.button !== 0) return
                const start = position(e)
                if (start) {
                  e.currentTarget.setPointerCapture(e.pointerId)
                  drag.current = { start, shape, pointer: e.pointerId }
                }
              }}
              onPointerMove={(e) => {
                const d = delta(e, shape)
                if (d)
                  e.currentTarget.setAttribute(
                    'transform',
                    `translate(${d.dx} ${d.dy})`
                  )
              }}
              onLostPointerCapture={(e) => {
                e.currentTarget.removeAttribute('transform')
                if (drag.current?.pointer === e.pointerId) drag.current = null
              }}
              onPointerUp={(e) => {
                const d = delta(e, shape)
                if (d) {
                  drag.current = null
                  onGesture(d)
                }
              }}
            >
              <title>{shape.label ?? shape.id}</title>
            </path>
          ))}
        </svg>
      </div>
    </div>
  )
}
