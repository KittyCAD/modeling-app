import { useEffect, useRef, useState } from 'react'
import {
  createResultView,
  palette,
} from '@src/lib/zookeeper/simulation/meshViewport'
import type { Asset } from '@src/lib/zookeeper/simulation/assets'
import { type Field, fields } from '@src/lib/zookeeper/simulation/run'
import { surfaceFor, type Volume } from '@src/lib/zookeeper/simulation/volume'
import styles from './FieldView.module.css'

const surfaceHint = 'Surface colors only'

function display(n: number) {
  return String(Number(n.toPrecision(4)))
}

export default function FieldView({
  viewport,
  onExpand,
  volume,
  mesh,
  field,
  onFields,
  onUnavailable,
}: {
  viewport: string
  onExpand?: () => void
  volume?: Asset
  mesh?: Asset
  field?: Field
  onUnavailable?: () => void
  onFields: (data: { source: Asset; names: string[] }) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const viewer = useRef<ReturnType<typeof createResultView>>(undefined)
  const [sample, probe] = useState<number>()
  const [pinned, setPinned] = useState(false)
  const open = useRef(onExpand)
  useEffect(() => {
    open.current = onExpand
  }, [onExpand])
  const [color, setColor] = useState(100)
  const colorPercent = onExpand ? 100 : color
  const [axis, setAxis] = useState(2)
  const [position, setPosition] = useState(
    field === 'velocity' || !field ? 50 : 100
  )
  const [loaded, setLoaded] = useState<{ source: Asset; grid: Volume | null }>()
  const grid = volume
    ? loaded?.source === volume
      ? loaded.grid
      : undefined
    : null
  const [error, setError] = useState('')
  useEffect(() => {
    if (error) onUnavailable?.()
  }, [error, onUnavailable])
  const [ready, setReady] = useState(false)
  const visible = ready && !error && grid !== undefined
  const value = field && grid?.fields[field]
  const unit = field ? fields[field].unit : ''

  useEffect(() => {
    if (!canvas.current) return
    try {
      const current = createResultView(
        canvas.current,
        (value, pin) => {
          probe(value)
          setPinned(!!pin)
        },
        () => {
          if (!open.current) return false
          open.current()
          return true
        }
      )
      viewer.current = current
      return () => {
        viewer.current = undefined
        current.dispose()
      }
    } catch {
      setError('3D requires WebGL. Use the saved image or download the files.')
    }
  }, [])
  useEffect(() => {
    viewer.current?.setColorPercent(colorPercent)
  }, [colorPercent])
  useEffect(() => {
    if (!viewer.current) return
    if (!volume) return
    const setGrid = (grid: Volume | null) => {
      setLoaded({ source: volume, grid })
      if (grid) onFields({ source: volume, names: Object.keys(grid.fields) })
    }
    let cancelled = false
    let worker: Worker | undefined
    const load = async () => {
      const bytes = await volume.read()
      if (cancelled) return
      worker = new Worker(new URL('./volume.worker.ts', import.meta.url), {
        type: 'module',
      })
      worker.onmessage = ({ data }: MessageEvent<Volume | null>) => {
        worker?.terminate()
        if (!cancelled) setGrid(data)
      }
      worker.onerror = () => {
        worker?.terminate()
        if (!cancelled) setGrid(null)
      }
      const copy = bytes.slice()
      worker.postMessage(copy, [copy.buffer])
    }
    void load().catch(() => {
      if (!cancelled) setGrid(null)
    })
    return () => {
      cancelled = true
      worker?.terminate()
    }
  }, [volume, onFields])
  useEffect(() => {
    const view = viewer.current
    if (!view || grid === undefined) return
    let cancelled = false
    if (!value) setReady(false)
    probe(undefined)
    const show = async () => {
      if (grid && value) {
        return view.show(
          surfaceFor(
            grid,
            value.values,
            position === 100 ? undefined : { axis, percent: position }
          ),
          value.range
        )
      }
      if (!mesh) return new Error('No supported 3D field for this result.')
      const bytes = await mesh.read()
      if (!cancelled) return view.show(bytes)
    }
    const frame = requestAnimationFrame(() => {
      void show()
        .then((result) => {
          if (cancelled) return
          setError(
            result instanceof Error
              ? 'Could not display this 3D field. Try the image or files.'
              : ''
          )
          setReady(!(result instanceof Error))
        })
        .catch(() => {
          if (!cancelled) setError('Could not read this 3D field.')
        })
    })
    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
    }
  }, [axis, position, grid, value, mesh])
  return (
    <>
      <div className={viewport}>
        <canvas
          ref={canvas}
          style={{
            visibility: visible ? 'visible' : 'hidden',
          }}
          aria-label={
            (field ? fields[field].label : 'Volume') +
            ' in 3D. Drag to rotate, scroll to zoom. ' +
            (onExpand
              ? 'Click to expand.'
              : value
                ? 'Click to pin a reading.'
                : surfaceHint + '.')
          }
        />
        {!visible ? (
          <span className={styles.message}>
            {error || 'Reading field data…'}
          </span>
        ) : (
          <>
            <div className={styles.viewTools}>
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => viewer.current?.zoom(1.25)}
              >
                +
              </button>
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => viewer.current?.zoom(0.8)}
              >
                −
              </button>
              <button
                type="button"
                aria-label="Reset view"
                onClick={() => viewer.current?.reset()}
              >
                Fit
              </button>
            </div>
            {(sample !== undefined || !value) && (
              <span className={styles.hint} aria-live="polite">
                {sample !== undefined
                  ? (pinned ? 'Pinned · ' : 'Interpolated · ') +
                    display(sample) +
                    ' ' +
                    unit
                  : surfaceHint}
              </span>
            )}
          </>
        )}
      </div>
      {value && !error && (
        <div className={styles.legend}>
          <span>{display(value.range.min)}</span>
          <i
            style={{
              background: 'linear-gradient(to right,' + palette.join(',') + ')',
            }}
          />
          <span>
            {display(value.range.max)} {unit}
          </span>
        </div>
      )}
      {visible && (value || !onExpand) && (
        <div className={styles.controls}>
          {value && (
            <div className={styles.control}>
              <label>
                Section{' '}
                <select
                  aria-label="Section axis"
                  value={axis}
                  onChange={(e) => setAxis(Number(e.target.value))}
                >
                  {['X', 'Y', 'Z'].map((a, i) => (
                    <option value={i} key={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </label>
              <input
                aria-label="Section position"
                type="range"
                min={1}
                max={100}
                value={position}
                onChange={(e) => setPosition(Number(e.target.value))}
              />
              <button
                type="button"
                title="Show the full volume"
                onClick={() => setPosition(100)}
              >
                {position === 100 ? 'Full' : position + '%'}
              </button>
            </div>
          )}
          {!onExpand && (
            <label className={styles.control}>
              Wireframe
              <input
                aria-label="Wireframe to color"
                aria-valuetext={
                  color + '% color, ' + (100 - color) + '% wireframe'
                }
                type="range"
                min={0}
                max={100}
                value={color}
                onChange={(e) => setColor(e.target.valueAsNumber)}
              />
              Color
            </label>
          )}
        </div>
      )}
    </>
  )
}
