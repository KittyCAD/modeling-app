import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import {
  contains,
  imagePoint,
  region,
  type Region,
  type Point,
} from '@src/lib/capture/geometry'
import { snapshot } from '@src/lib/capture/snapshot'
import styles from './Capture.module.css'

type Tool = 'select' | 'draw'
type Shot = Awaited<ReturnType<typeof snapshot>>
type Stroke = { color: string | null; width: number; points: Point[] }
const pens = {
  Orange: '#ff623d',
  Blue: '#376bff',
  Green: '#00b987',
  White: '#fff',
  Black: '#111',
}

function paint(ctx: CanvasRenderingContext2D, stroke: Stroke) {
  ctx.globalCompositeOperation =
    stroke.color === null ? 'destination-out' : 'source-over'
  ctx.strokeStyle = stroke.color ?? '#000'
  ctx.lineWidth = stroke.width
  ctx.lineJoin = ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(stroke.points[0].x, stroke.points[0].y)
  for (const p of stroke.points) ctx.lineTo(p.x, p.y)
  ctx.stroke()
}

function Capture({
  shot,
  initial,
  finish,
}: {
  shot: Shot
  initial: Tool
  finish: (file?: File) => void
}) {
  const { image, areas } = shot
  const { width, height } = image
  const whole = { x: 0, y: 0, width, height }
  const [tool, setTool] = useState(initial)
  const [crop, setCrop] = useState<Region>(whole)
  const [hover, setHover] = useState<Region>()
  const [color, setColor] = useState<string | null>(pens.Orange)
  const [size, setSize] = useState(4)
  const [strokes, setStrokes] = useState<Stroke[]>([])
  const [redo, setRedo] = useState<Stroke[]>([])
  const [error, setError] = useState(false)
  const [saving, setSaving] = useState(false)
  const drag = useRef<Point>(null)
  const pen = useRef<Stroke>(null)
  const preview = useRef<HTMLDivElement>(null)
  const background = useRef<HTMLCanvasElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    background.current?.getContext('2d')?.drawImage(image, 0, 0)
    const node = preview.current
    if (!node || window.matchMedia('(prefers-reduced-motion: reduce)').matches)
      return

    // Start exactly over the live app, even when the toolbar wraps into several rows.
    const { left, top, width, height } = node.getBoundingClientRect()
    if (!width || !height) return
    const enter = node.animate(
      [
        {
          transform: `translate(${-left}px, ${-top}px) scale(${innerWidth / width}, ${innerHeight / height})`,
          borderRadius: '0px',
        },
        { transform: 'none', borderRadius: '8px' },
      ],
      { duration: 120, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }
    )
    return () => enter.cancel()
  }, [image])
  function redraw() {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, width, height)
    strokes.forEach((s) => paint(ctx, s))
  }
  useLayoutEffect(redraw, [strokes, width, height])
  function point(e: PointerEvent<HTMLCanvasElement>) {
    return imagePoint(
      { x: e.clientX, y: e.clientY },
      e.currentTarget.getBoundingClientRect(),
      image
    )
  }
  function move(e: PointerEvent<HTMLCanvasElement>) {
    if (!e.isPrimary) return
    const p = point(e)
    if (!drag.current) {
      if (tool === 'select' && crop.width === width && crop.height === height)
        setHover(areas.find((a) => contains(a.box, p))?.box)
      return
    }
    if (pen.current) {
      const stroke = pen.current
      const last = stroke.points[stroke.points.length - 1]
      stroke.points.push(p)
      const ctx = e.currentTarget.getContext('2d')
      if (ctx) paint(ctx, { ...stroke, points: [last, p] })
    } else {
      const box = region(drag.current, p)
      setHover(
        box.width > 2 && box.height > 2
          ? box
          : areas.find((a) => contains(a.box, p))?.box
      )
    }
  }
  function attach() {
    const output = document.createElement('canvas')
    output.width = crop.width
    output.height = crop.height
    const ctx = output.getContext('2d')
    const failed = () => {
      setError(true)
      setSaving(false)
    }
    if (!ctx || !canvas.current) return failed()
    setSaving(true)
    try {
      ctx.drawImage(image, -crop.x, -crop.y)
      ctx.drawImage(canvas.current, -crop.x, -crop.y)
      output.toBlob((blob) => {
        if (!blob) return failed()
        finish(
          new File([blob], 'capture-' + crypto.randomUUID() + '.png', {
            type: 'image/png',
          })
        )
      })
    } catch {
      failed()
    }
  }
  const box = hover ?? crop
  return (
    <div className={styles.frame}>
      <div className={styles.hint}>
        {error
          ? 'Could not export this capture. Try again.'
          : tool === 'select'
            ? 'Click an Area or drag to select a region'
            : 'Draw on the image to mark it up'}{' '}
        · {box.width} × {box.height}
      </div>
      <div className={styles.stage}>
        <div
          ref={preview}
          className={styles.image}
          style={{
            aspectRatio: width / height,
            width: 'min(100cqw, ' + (100 * width) / height + 'cqh)',
          }}
        >
          <canvas
            ref={background}
            width={width}
            height={height}
            aria-hidden="true"
          />
          <canvas
            ref={canvas}
            width={width}
            height={height}
            aria-label="Capture preview"
            onPointerDown={(e) => {
              if (!e.isPrimary || e.button !== 0 || drag.current) return
              e.currentTarget.setPointerCapture(e.pointerId)
              const p = point(e)
              drag.current = p
              if (tool === 'draw')
                pen.current = {
                  points: [p],
                  color,
                  width:
                    (size * width) /
                    e.currentTarget.getBoundingClientRect().width,
                }
            }}
            onPointerMove={move}
            onPointerLeave={() => {
              if (!drag.current) setHover(undefined)
            }}
            onPointerCancel={() => {
              drag.current = null
              pen.current = null
              setHover(undefined)
              redraw()
            }}
            onPointerUp={(e) => {
              if (!e.isPrimary || !drag.current) return
              const p = point(e)
              if (pen.current) {
                move(e)
                setStrokes([...strokes, pen.current])
                setRedo([])
              } else {
                const rect = region(drag.current, p)
                setCrop(
                  rect.width > 2 && rect.height > 2
                    ? rect
                    : (areas.find((a) => contains(a.box, p))?.box ?? crop)
                )
              }
              drag.current = null
              pen.current = null
              setHover(undefined)
            }}
          />
          <div
            className={styles.crop}
            style={{
              left: (box.x / width) * 100 + '%',
              top: (box.y / height) * 100 + '%',
              width: (box.width / width) * 100 + '%',
              height: (box.height / height) * 100 + '%',
            }}
          />
        </div>
      </div>
      <div className={styles.toolbar}>
        <button
          aria-pressed={tool === 'select'}
          onClick={() => setTool('select')}
        >
          Select
        </button>
        <button aria-pressed={tool === 'draw'} onClick={() => setTool('draw')}>
          Draw
        </button>
        <select
          aria-label="Capture region"
          value={
            crop.width === width && crop.height === height
              ? 'all'
              : areas.findIndex((a) => a.box === crop)
          }
          onChange={(e) => setCrop(areas[Number(e.target.value)]?.box ?? whole)}
        >
          <option value="all">Whole app</option>
          <option value="-1" disabled>
            Custom region
          </option>
          {areas.map(({ label }, i) => (
            <option key={i} value={i}>
              {label}
            </option>
          ))}
        </select>
        {tool === 'draw' && (
          <>
            {Object.entries(pens).map(([name, value]) => (
              <button
                key={name}
                className={styles.pen}
                aria-label={name + ' pen'}
                title={name}
                aria-pressed={color === value}
                style={{ background: value }}
                onClick={() => setColor(value)}
              />
            ))}
            <button
              aria-pressed={color === null}
              onClick={() => setColor(null)}
            >
              Erase
            </button>
            <input
              type="range"
              min={1}
              max={20}
              value={size}
              aria-label="Brush size"
              onChange={(e) => setSize(Number(e.target.value))}
            />
          </>
        )}
        <button
          disabled={!strokes.length}
          onClick={() => {
            setRedo([...redo, strokes[strokes.length - 1]])
            setStrokes(strokes.slice(0, -1))
          }}
        >
          Undo
        </button>
        <button
          disabled={!redo.length}
          onClick={() => {
            setStrokes([...strokes, redo[redo.length - 1]])
            setRedo(redo.slice(0, -1))
          }}
        >
          Redo
        </button>
        <button
          disabled={!strokes.length}
          onClick={() => {
            setRedo([])
            setStrokes([])
          }}
        >
          Clear
        </button>
        <button onClick={() => finish()}>Cancel</button>
        <button className={styles.attach} disabled={saving} onClick={attach}>
          Attach
        </button>
      </div>
    </div>
  )
}

let running = false
export async function capture(initial: Tool) {
  if (running) return
  running = true
  try {
    const shot = await snapshot()
    const dialog = document.createElement('dialog')
    dialog.className = styles.dialog
    dialog.setAttribute('aria-label', 'Capture attachment')
    const host =
      document.querySelector('[data-capture-exclude]') ?? document.body
    host.append(dialog)
    const root = createRoot(dialog)
    try {
      return await new Promise<File | undefined>((resolve) => {
        dialog.oncancel = (e) => {
          e.preventDefault()
          resolve(undefined)
        }
        dialog.onkeydown = (e) => {
          e.stopPropagation()
          if (e.key === 'Escape') {
            e.preventDefault()
            resolve(undefined)
          }
        }
        dialog.showModal()
        // Paint the frozen frame and opaque backdrop together.
        flushSync(() => {
          root.render(
            <Capture shot={shot} initial={initial} finish={resolve} />
          )
        })
      })
    } finally {
      dialog.close()
      root.unmount()
      dialog.remove()
    }
  } finally {
    running = false
  }
}
