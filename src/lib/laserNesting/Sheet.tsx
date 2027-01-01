import { mm, paths, svgPath } from '@src/lib/laserNesting/export'
import {
  type Cut,
  move,
  type Sheet,
  type Stock,
  validPlacement,
} from '@src/lib/laserNesting/nest'
import {
  type PointerEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'

export const colors = [
  '#5fbcff',
  '#4fd5bd',
  '#ffba62',
  '#b496ff',
  '#ff8890',
  '#8acd6d',
]
export function swatch(i: number) {
  return colors[i % colors.length]
}
export function PlanView({
  sheet,
  stock,
  selected,
  select,
  place,
  disabled,
}: {
  sheet: Sheet
  stock: Stock
  selected: string
  select: (id: string) => void
  place: (cut: Cut) => void
  disabled: boolean
}) {
  const id = useId()
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<
    { item: Cut; dx: number; dy: number; pointer: number } | undefined
  >(undefined)
  const [live, show] = useState<Cut>()
  const [zoom, magnify] = useState(1)
  const [preview, setPreview] = useState(false)
  const [path, setPath] = useState(0)
  const [playing, play] = useState(false)
  const order = useMemo(() => paths(sheet), [sheet])
  const index = Math.min(order.length - 1, path)
  const active = order[index]
  const bad = !!live && !validPlacement(live, sheet, stock)
  const { width: w, height: h, margin } = stock
  const scale = Math.max(w / 600, h / 400)
  const gutter = scale * 38
  const unit = 10 ** Math.floor(Math.log10(Math.max(w, h) / 6))
  const cell =
    [unit, 2 * unit, 5 * unit, 10 * unit].find(
      (t) => t >= Math.max(w, h) / 28
    ) ?? unit
  const size = Math.max(0.2, Math.min(w, h) * 0.03)
  useEffect(() => {
    if (!playing) {
      return
    }
    const timer = setInterval(() => {
      setPath((n) => (n + 1) % order.length)
    }, 440)
    return () => clearInterval(timer)
  }, [playing, order.length])
  useEffect(() => {
    if (disabled) {
      drag.current = undefined
      show(undefined)
      play(false)
    }
  }, [disabled])
  function pointer(e: PointerEvent<SVGSVGElement>) {
    const matrix = svg.current?.getScreenCTM()
    if (!matrix) {
      return
    }
    const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      matrix.inverse()
    )
    return { x: point.x, y: h - point.y }
  }
  function begin(e: PointerEvent<SVGSVGElement>) {
    if (
      preview ||
      disabled ||
      e.button !== 0 ||
      !(e.target instanceof Element)
    ) {
      return
    }
    const hit = e.target
      .closest('[data-instance]')
      ?.getAttribute('data-instance')
    const item = sheet.cuts.find((c) => c.id === hit)
    const point = pointer(e)
    if (!item || !point) {
      return
    }
    select(item.id)
    drag.current = {
      item,
      dx: point.x - item.x,
      dy: point.y - item.y,
      pointer: e.pointerId,
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  function moving(e: PointerEvent<SVGSVGElement>) {
    const point = pointer(e)
    const d = drag.current
    if (!d || d.pointer !== e.pointerId || !point || disabled) {
      return
    }
    const snap = (v: number) => Math.round(v * 10) / 10
    show(move(d.item, snap(point.x - d.dx), snap(point.y - d.dy)))
  }
  function finish() {
    if (live && drag.current && !disabled) {
      place(live)
    }
    show(undefined)
    drag.current = undefined
  }
  function inspect(on: boolean) {
    setPreview(on)
    play(false)
    setPath(0)
  }
  return (
    <>
      <div className="lsr-board-head">
        <div className="lsr-segment">
          <button
            type="button"
            aria-pressed={!preview}
            onClick={() => inspect(false)}
          >
            Layout
          </button>
          <button
            type="button"
            disabled={disabled}
            aria-pressed={preview}
            onClick={() => inspect(true)}
          >
            Cut order
          </button>
        </div>
        <div className="lsr-zoom">
          <button
            type="button"
            disabled={zoom === 1}
            onClick={() => magnify(Math.max(1, zoom / 1.4))}
            aria-label="Zoom out"
          >
            −
          </button>
          <button
            type="button"
            aria-label="Fit sheet"
            title="Fit sheet"
            onClick={() => magnify(1)}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            disabled={zoom >= 4}
            onClick={() => magnify(Math.min(4, zoom * 1.4))}
            aria-label="Zoom in"
          >
            +
          </button>
        </div>
      </div>
      <div className="lsr-canvas" data-busy={disabled}>
        <svg
          ref={svg}
          className="lsr-stock"
          viewBox={[-gutter, -gutter, w + 2 * gutter, h + 2 * gutter].join(' ')}
          style={{ width: `${zoom * 100}%`, height: `${zoom * 100}%` }}
          aria-label="Nested sheet in millimeters"
          role="img"
          onPointerDown={begin}
          onPointerMove={moving}
          onPointerUp={finish}
          onPointerCancel={() => {
            drag.current = undefined
            show(undefined)
          }}
        >
          <title>Nested sheet in millimeters</title>
          <defs>
            <pattern
              id={id}
              patternUnits="userSpaceOnUse"
              width={cell}
              height={cell}
            >
              <path
                d={`M0 ${cell}V0H${cell}`}
                fill="none"
                stroke="#435265"
                strokeWidth={scale * 0.85}
              />
            </pattern>
          </defs>
          <rect
            width={w}
            height={h}
            fill="#253140"
            stroke="#8290a3"
            strokeWidth={scale}
          />
          <rect width={w} height={h} fill={`url(#${id})`} />
          <rect
            x={margin}
            y={margin}
            width={w - margin * 2}
            height={h - margin * 2}
            fill="none"
            stroke="#a3afbf"
            strokeDasharray={scale * 3}
            strokeWidth={scale * 0.7}
          />
          <g fill="#c5d2e4" fontSize={13 * scale} textAnchor="middle">
            <text x={w / 2} y={-14 * scale}>
              {mm(w)} mm
            </text>
            <text transform={`translate(${-14 * scale} ${h / 2}) rotate(-90)`}>
              {mm(h)} mm
            </text>
          </g>
          <g fill="none" stroke="#8494a9" strokeWidth={0.8 * scale}>
            <path
              d={`M0 ${-8 * scale}v${-18 * scale}M0 ${-18 * scale}H${w / 2 - 49 * scale}M${w} ${-8 * scale}v${-18 * scale}M${w} ${-18 * scale}H${w / 2 + 49 * scale}`}
            />
            <path
              d={`M${-8 * scale} 0h${-18 * scale}M${-18 * scale} 0V${h / 2 - 49 * scale}M${-8 * scale} ${h}h${-18 * scale}M${-18 * scale} ${h}V${h / 2 + 49 * scale}`}
            />
          </g>
          <g transform={`translate(0 ${h}) scale(1 -1)`}>
            {sheet.cuts.map((base) => {
              const c = live?.id === base.id ? live : base
              const isSelected = preview
                ? active.part.id === c.id
                : selected === c.id
              const tint = bad && live === c ? '#ff706a' : swatch(c.ordinal)
              return (
                <g
                  key={c.id}
                  data-instance={c.id}
                  style={{
                    cursor: preview ? 'default' : live ? 'grabbing' : 'grab',
                  }}
                >
                  <title>
                    {c.label} · {c.id} · {c.rotation}°
                  </title>
                  <path
                    fill={tint}
                    fillOpacity={preview ? 0.075 : isSelected ? 0.42 : 0.22}
                    fillRule="evenodd"
                    stroke={isSelected && !preview && !bad ? '#fff' : tint}
                    d={svgPath(c.loops)}
                    strokeWidth={isSelected ? 1.7 : 1.15}
                    strokeOpacity={preview ? 0.25 : 1}
                    vectorEffect="non-scaling-stroke"
                  />
                  {!preview && Math.min(c.width, c.height) > size * 3 && (
                    <text
                      transform={`translate(${c.x + c.width / 2} ${c.y + c.height / 2}) scale(1 -1)`}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      fontSize={Math.min(12 * scale, size * 1.48)}
                      fontWeight={600}
                      fill={isSelected ? 'white' : tint}
                      stroke="#223047"
                      strokeWidth={scale * 2}
                      paintOrder="stroke"
                      pointerEvents="none"
                    >
                      {c.id}
                    </text>
                  )}
                </g>
              )
            })}
            {preview &&
              order
                .slice(0, index + 1)
                .map((c, i) => (
                  <path
                    key={svgPath([c.loop])}
                    d={svgPath([c.loop])}
                    fill="none"
                    stroke={i === index ? '#ffce64' : '#45ddc0'}
                    strokeWidth={i === index ? 2.5 : 1.5}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
          </g>
        </svg>
      </div>
      {preview ? (
        <div className="lsr-path">
          <button type="button" onClick={() => play(!playing)}>
            {playing ? 'Pause' : 'Play'}
          </button>
          <span>
            Path {index + 1} / {order.length} ·{' '}
            {active.kind === 'INNER' ? 'Hole' : 'Outside'} · {active.part.id}
          </span>
          <input
            aria-label="Cut number"
            type="range"
            min={1}
            max={order.length}
            value={index + 1}
            onChange={(e) => {
              setPath(Number(e.target.value) - 1)
              play(false)
            }}
          />
          <small>Suggested order · confirm in CAM</small>
        </div>
      ) : (
        <p className="lsr-hint">
          {live
            ? bad
              ? 'Insufficient clearance · release to revert'
              : `X ${mm(live.x)} · Y ${mm(live.y)} mm`
            : 'Drag to move · dashed line marks the margin · origin at lower left'}
        </p>
      )}
    </>
  )
}
