import { Icon } from '@src/lib/printing/icons'
import { LayerInspector } from '@src/lib/printing/LayerInspector'
import { drawLayer } from '@src/lib/printing/layer'
import { buildSize, type Estimate, type Model } from '@src/lib/printing/print'
import type { Paths } from '@src/lib/printing/toolpaths'
import { features } from '@src/lib/printing/toolpaths'
import { type Display, viewer } from '@src/lib/printing/viewer'
import { useEffect, useRef, useState } from 'react'

export function duration(seconds: number) {
  const minutes = Math.ceil(seconds / 60)
  return (
    (minutes >= 60 ? Math.floor(minutes / 60) + 'h ' : '') +
    (minutes % 60) +
    'm'
  )
}

export function Stats({ estimate: e }: { estimate: Estimate }) {
  return (
    <div className="zp-stats">
      <div>
        <Icon name="clock" />
        <span>Print time</span>
        <strong>{duration(e.seconds)}</strong>
      </div>
      <div>
        <Icon name="spool" />
        <span>Filament</span>
        <strong>
          {e.grams.toFixed(2)} g <small>{(e.length / 1000).toFixed(2)} m</small>
        </strong>
      </div>
      <div>
        <Icon name="layers" />
        <span>Supports</span>
        <strong>
          {e.supportGrams > 0 ? e.supportGrams.toFixed(2) + ' g' : 'None'}
        </strong>
      </div>
    </div>
  )
}

interface Props {
  model: Model
  mesh: Pick<Display, 'stl' | 'size' | 'placement' | 'additional'>
  paths?: Paths
  flat: boolean
  fallback: () => void
  ready: (ok: boolean) => void
}

export function Preview({ model, mesh, paths, flat, fallback, ready }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const scene = useRef<ReturnType<typeof viewer> | undefined>(undefined)
  const [failure, setFailure] = useState(false)
  const [hidden, setHidden] = useState<number[]>([])
  const [filter, setFilter] = useState<number>()
  const [single, setSingle] = useState(false)
  const [layer, setLayer] = useState(
    flat && paths
      ? Math.ceil(paths.layers.length / 2)
      : (paths?.layers.length ?? 1)
  )
  const bed = buildSize(model)
  useEffect(() => {
    const el = canvas.current
    if (!flat || !paths || !el) return
    const draw = () => {
      const ok = drawLayer(el, paths, layer, hidden)
      setFailure(!ok)
      ready(ok)
    }
    const resize = new ResizeObserver(draw)
    resize.observe(el)
    draw()
    return () => resize.disconnect()
  }, [paths, flat, layer, hidden, ready])
  useEffect(() => {
    if (!canvas.current || flat) return
    let failed = false
    const fail = () => {
      failed = true
      ready(false)
      fallback()
    }
    try {
      if (!canvas.current.getContext('webgl2', { antialias: true })) {
        fail()
        return
      }
      scene.current = viewer(canvas.current, { bed, ...mesh, paths }, fail)
      const id = requestAnimationFrame(() => {
        if (!failed) ready(true)
      })
      return () => {
        cancelAnimationFrame(id)
        scene.current?.dispose()
        scene.current = undefined
      }
    } catch {
      fail()
    }
  }, [bed, mesh, paths, ready, flat, fallback])
  useEffect(() => {
    scene.current?.show(layer, single, hidden)
  }, [layer, single, hidden, bed, mesh, paths, flat])
  return (
    <>
      <div className="zp-viewport">
        <canvas
          key={flat ? '2d' : 'webgl'}
          ref={canvas}
          className={flat ? 'zp-flat' : undefined}
          aria-label={paths ? 'Sliced toolpaths' : 'Selected body'}
        />
        {!flat && (
          <div className="zp-views" aria-label="Camera">
            <button
              type="button"
              aria-label="Fit model"
              title="Fit model"
              onClick={() => scene.current?.reset('fit')}
            >
              <Icon name="fit" />
            </button>
            <button
              type="button"
              aria-label="Top view"
              title="Top view"
              onClick={() => scene.current?.reset('top')}
            >
              <Icon name="top" />
            </button>
            <button
              type="button"
              aria-label="Show entire plate"
              title="Show entire plate"
              onClick={() => scene.current?.reset('bed')}
            >
              <Icon name="bed" />
            </button>
          </div>
        )}
        <div className="zp-view-label">
          {paths ? (
            <>
              <Icon name="layers" />
              {flat ? '2D layer' : 'Toolpaths'}
            </>
          ) : (
            <>
              <Icon name="box" />
              {mesh.additional?.length
                ? mesh.additional.length + 1 + ' solids'
                : mesh.placement && mesh.placement.positions.length > 1
                  ? mesh.placement.positions.length + ' copies'
                  : 'Part preview'}
            </>
          )}
        </div>
        {failure ? (
          <p className="zp-view-error" role="alert">
            Canvas unavailable. Try another browser to preview this plate.
          </p>
        ) : null}
        {paths ? (
          <div className="zp-legend" aria-label="Toolpath types">
            {paths.features.map((i) => (
              <button
                key={i}
                type="button"
                aria-pressed={!hidden.includes(i)}
                disabled={
                  !hidden.includes(i) &&
                  hidden.length === paths.features.length - 1
                }
                onClick={() => {
                  if (filter === i) setFilter(undefined)
                  setHidden((old) =>
                    old.includes(i) ? old.filter((n) => n !== i) : [...old, i]
                  )
                }}
              >
                <i style={{ background: features[i].color }} />
                {features[i].name}
              </button>
            ))}
          </div>
        ) : (
          <div className="zp-dim">
            {mesh.additional?.length
              ? (mesh.additional.length + 1) *
                  (mesh.placement?.positions.length ?? 1) +
                ' pieces on plate'
              : mesh.size.map((x) => Number(x.toFixed(2))).join(' × ') + ' mm'}
          </div>
        )}
      </div>
      {paths && (
        <LayerInspector
          paths={paths}
          layer={layer}
          seek={setLayer}
          filter={filter}
          onFilter={(kind) => {
            setFilter(kind)
            if (kind !== undefined) {
              setHidden((old) => old.filter((n) => n !== kind))
              if (!flat) setSingle(true)
            }
          }}
          flat={flat}
          single={single}
          onSingle={setSingle}
        />
      )}
    </>
  )
}

export type Mode = 'part' | 'paths' | 'layer'

export function PreviewMode({
  mode,
  onChange,
}: {
  mode: Mode
  onChange: (view: Mode) => void
}) {
  return (
    <div className="zp-switch" role="group" aria-label="Preview mode">
      {(
        [
          ['part', 'Part', 'box'],
          ['paths', 'Toolpaths', 'layers'],
          ['layer', '2D', 'top'],
        ] as const
      ).map(([view, label, icon]) => (
        <button
          type="button"
          key={view}
          aria-pressed={mode === view}
          onClick={() => {
            if (mode === view) return
            onChange(view)
          }}
        >
          <Icon name={icon} />
          {label}
        </button>
      ))}
    </div>
  )
}
