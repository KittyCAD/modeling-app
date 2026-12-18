import { useEffect, useState, useRef, useMemo } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { Services } from '@src/lib/analysis/AnalysisArea'
import type { MeshFiles } from '@src/lib/analysis/reports'
import {
  displayValue,
  fields,
  palette,
  resultRanges,
  type MeshControls,
  type Ranges,
} from '@src/lib/analysis/mesh'
import { createResultView } from '@src/lib/analysis/meshViewport'
import {
  ZookeeperManagerTransitions,
  type ZookeeperManagerActor,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import { surfaceFor, type Volume, type Cut } from '@src/lib/analysis/volume'
import styles from './MeshViewer.module.css'

type Props = MeshControls & {
  files: MeshFiles
  actor?: ZookeeperManagerActor
  job: string
  title: string
  subtitle: string
  opening: OpenProjectSession
  operations: Services['operations']
}

export default function MeshViewer({
  files,
  actor,
  job,
  title,
  subtitle,
  opening,
  operations,
  settings,
  onSettingsChange,
}: Props) {
  const { wireframe, field: preferred } = settings
  const field =
    preferred && (files.has(preferred + '.obj') || files.has('fields.vtu'))
      ? preferred
      : files.has('displacement.obj') && !files.has('von_mises.obj')
        ? 'displacement'
        : 'von_mises'
  const [ranges, setRanges] = useState<Ranges>()
  const [expanded, expand] = useState(false)
  const [failed, fail] = useState(false)
  const [probe, inspect] = useState<{ value: number; id: number }>()
  const canvas = useRef<HTMLCanvasElement>(null)
  const view = useRef<ReturnType<typeof createResultView> | undefined>(
    undefined
  )
  const modal = useRef<HTMLDialogElement>(null)
  const requested = useRef(new Set<string>())
  const name = field + '.obj'
  const item = files.get(name)
  const data = item?.file.data
  const ref = item?.file.attachment_ref
  const status = item?.fetch?.status
  const vtu = files.get('fields.vtu')
  const [cut, setCut] = useState<Cut>()
  const [scale, warp] = useState(0)
  const [volume, setVolume] = useState<Volume | null>()
  const useVolume = !!vtu && (expanded || !item)
  const full = useVolume && volume
  const range = (full && full.ranges[field]) || ranges?.[field]
  const surface = useMemo(
    () =>
      full
        ? surfaceFor(
            full,
            field,
            expanded ? scale : 0,
            expanded ? cut : undefined
          )
        : undefined,
    [full, field, scale, cut, expanded]
  )
  const fieldData = vtu?.file.data
  const fieldRef = vtu?.file.attachment_ref
  const fieldStatus = vtu?.fetch?.status
  const peak = volume?.ranges.displacement.max
  const maxScale =
    volume && peak
      ? Math.max(
          1,
          Math.min(10000, Math.round((0.2 * volume.frame.radius) / peak))
        )
      : 0
  useEffect(() => {
    if (
      !useVolume ||
      !actor ||
      !fieldRef ||
      fieldData?.length ||
      fieldStatus ||
      requested.current.has('fields.vtu')
    )
      return
    requested.current.add('fields.vtu')
    actor.send({
      type: ZookeeperManagerTransitions.AttachmentFetch,
      attachmentRef: fieldRef,
    })
  }, [useVolume, actor, fieldRef, fieldStatus, fieldData])
  useEffect(() => {
    if (!useVolume || !fieldData?.length || volume !== undefined) return
    if (fieldData.length > 64 * 1024 * 1024) {
      setVolume(null)
      return
    }
    const worker = new Worker(new URL('./volume.worker.ts', import.meta.url), {
      type: 'module',
    })
    worker.onmessage = ({ data }: MessageEvent<Volume | null>) =>
      setVolume(data)
    worker.onerror = () => setVolume(null)
    const input = Uint8Array.from(fieldData)
    worker.postMessage(input, [input.buffer])
    return () => worker.terminate()
  }, [useVolume, fieldData, volume])
  const info = fields[field]
  const load = () => {
    if (ref)
      actor?.send({
        type: ZookeeperManagerTransitions.AttachmentFetch,
        attachmentRef: ref,
      })
  }
  useEffect(() => {
    if (
      full ||
      data?.length ||
      !actor ||
      !ref ||
      status ||
      requested.current.has(name)
    )
      return
    requested.current.add(name)
    actor.send({
      type: ZookeeperManagerTransitions.AttachmentFetch,
      attachmentRef: ref,
    })
  }, [actor, name, ref, status, data, full])
  useEffect(() => {
    const cancel = new AbortController()
    void resultRanges(opening, operations, job, cancel.signal)
      .then((result) => {
        if (!cancel.signal.aborted) setRanges(result)
      })
      .catch(() => {})
    return () => cancel.abort()
  }, [opening, operations, job])
  useEffect(() => {
    if (expanded) modal.current?.showModal()
    if (!canvas.current) return
    try {
      const current = createResultView(canvas.current, inspect)
      view.current = current
      return () => {
        current.dispose()
        view.current = undefined
      }
    } catch {
      fail(true)
    }
  }, [expanded])
  useEffect(() => {
    const source = surface ?? (data?.length ? data : undefined)
    if (!source || !view.current) return
    try {
      const error = view.current.show(source, range)
      fail(!!error)
    } catch {
      fail(true)
    }
  }, [data, surface, range, expanded])
  useEffect(() => view.current?.setWireframe(wireframe), [wireframe, expanded])
  const ready = !!surface || !!data?.length
  const toolbar = (
    <div className={styles.fields}>
      {(['von_mises', 'displacement'] as const).map((key) => (
        <button
          type="button"
          key={key}
          aria-pressed={field === key}
          disabled={!files.has(key + '.obj') && !vtu}
          onClick={() => onSettingsChange({ field: key, wireframe })}
        >
          {fields[key].label}
        </button>
      ))}
    </div>
  )
  const panel = (
    <section aria-label="3D analysis results" className={styles.viewer}>
      {expanded ? (
        <header className={styles.heading}>
          <div className="min-w-0">
            <h2 className="m-0 truncate text-sm font-semibold">
              {title || 'Analysis results'}
            </h2>
            {subtitle && (
              <p className="m-0 truncate text-xs text-2">{subtitle}</p>
            )}
          </div>
          {toolbar}
          <button
            type="button"
            className="justify-self-end"
            aria-label="Close"
            title="Close"
            onClick={() => modal.current?.close()}
          >
            <CustomIcon name="close" className="h-4 w-4" aria-hidden />
          </button>
        </header>
      ) : (
        toolbar
      )}
      <div className={styles.stage}>
        <canvas
          ref={canvas}
          aria-label={'3D ' + info.title}
          role="img"
          className={ready && !failed ? '' : 'invisible'}
        />
        {(failed || (!ready && !(useVolume && !item))) && (
          <div
            className="absolute inset-0 flex items-center justify-center p-2 text-center"
            role="status"
          >
            {failed ? (
              'Unable to display this mesh.'
            ) : status === 'loading' ? (
              'Loading mesh…'
            ) : ref && actor ? (
              <button type="button" onClick={load}>
                {status === 'error' ? 'Retry loading mesh' : 'Load 3D mesh'}
              </button>
            ) : useVolume ? (
              volume === null ? (
                '3D surface unavailable.'
              ) : (
                'Preparing 3D surface…'
              )
            ) : (
              'Open the chat for this analysis to load the mesh.'
            )}
          </div>
        )}
        {ready && !failed && (
          <button
            type="button"
            className={styles.reset}
            title="Reset view"
            aria-label="Reset mesh view"
            onClick={() => view.current?.reset()}
          >
            <CustomIcon
              name="arrowRotateFullRight"
              className="h-4 w-4"
              aria-hidden
            />
          </button>
        )}
      </div>
      {expanded && (
        <div
          className="flex flex-col items-center gap-1 px-2 text-center text-2"
          role="status"
        >
          <span>
            Drag to rotate · Scroll to zoom{full ? ' · Click to probe' : ''}
          </span>
          {full ? (
            <span className="tabular-nums text-default">
              {probe
                ? (probe.id >= full.points.length / 3
                    ? 'Interpolated cut vertex'
                    : 'Nearest node') +
                  ' · ' +
                  displayValue(probe.value) +
                  ' ' +
                  info.unit
                : (full.cells.length / 10).toLocaleString() +
                  ' elements · ' +
                  (full.points.length / 3).toLocaleString() +
                  ' nodes'}
            </span>
          ) : null}
          {full && maxScale > 0 && (
            <span className={styles.scaleNote}>
              <span>
                {scale === 0
                  ? 'Undeformed shape'
                  : scale === 1
                    ? 'Actual deformation'
                    : `Shape exaggerated ${scale}×`}
              </span>
              <span aria-hidden>·</span>
              <span>Values at actual scale</span>
            </span>
          )}
        </div>
      )}
      {useVolume && !full && (
        <div role="status" className="p-2 text-center text-2">
          {volume === null ? (
            'This field format or size is unsupported. Try the solver plots.'
          ) : !fieldData?.length &&
            fieldStatus !== 'loading' &&
            fieldRef &&
            actor ? (
            <button
              type="button"
              onClick={() =>
                actor.send({
                  type: ZookeeperManagerTransitions.AttachmentFetch,
                  attachmentRef: fieldRef,
                })
              }
            >
              {fieldStatus === 'error'
                ? 'Retry loading solver fields'
                : 'Load solver fields'}
            </button>
          ) : fieldData?.length || fieldStatus === 'loading' ? (
            'Loading solver fields…'
          ) : (
            'Solver fields unavailable.'
          )}
        </div>
      )}
      <div className={styles.legend}>
        <div className="flex items-center justify-between gap-1">
          <span>
            {info.title} ({info.unit})
          </span>
        </div>
        <div className="flex h-1.5 overflow-hidden rounded-sm" aria-hidden>
          {palette.map((color) => (
            <i
              key={color}
              className="flex-1"
              style={{ backgroundColor: color }}
            />
          ))}
        </div>
        <div className="flex justify-between tabular-nums">
          <span>{range ? displayValue(range.min) : 'Low'}</span>
          <span>{range ? displayValue(range.max) : 'High'}</span>
        </div>
      </div>
      <div className={styles.actions}>
        <fieldset className={styles.fields} aria-label="Display mode">
          <button
            type="button"
            aria-pressed={!wireframe}
            onClick={() => onSettingsChange({ ...settings, wireframe: false })}
          >
            Faces
          </button>
          <button
            type="button"
            aria-pressed={wireframe}
            onClick={() => onSettingsChange({ ...settings, wireframe: true })}
          >
            Mesh
          </button>
        </fieldset>
        {expanded && full && (
          <>
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={!!cut}
                onChange={(event) =>
                  setCut(
                    event.target.checked ? { axis: 2, percent: 50 } : undefined
                  )
                }
              />
              Section
            </label>
            {cut && (
              <div className="flex items-center gap-2">
                <select
                  aria-label="Section axis"
                  className="rounded border b-4 bg-default px-2 py-1 text-xs"
                  value={cut.axis}
                  onChange={(event) =>
                    setCut({ ...cut, axis: Number(event.target.value) })
                  }
                >
                  {['X', 'Y', 'Z'].map((axis, i) => (
                    <option key={axis} value={i}>
                      {axis}
                    </option>
                  ))}
                </select>
                <input
                  type="range"
                  min={1}
                  max={99}
                  aria-label="Section position"
                  value={cut.percent}
                  onChange={(event) =>
                    setCut({ ...cut, percent: event.target.valueAsNumber })
                  }
                />
                <span className="w-8 tabular-nums">{cut.percent}%</span>
              </div>
            )}
            {maxScale > 0 && (
              <label className="flex items-center gap-2">
                Deformation
                <input
                  type="range"
                  min={0}
                  max={maxScale}
                  aria-label="Deformation scale"
                  value={scale}
                  onChange={(event) => warp(event.target.valueAsNumber)}
                />
                <span className="w-12 tabular-nums">{scale}×</span>
              </label>
            )}
          </>
        )}
        {!expanded && (
          <button type="button" onClick={() => expand(true)}>
            Expand
          </button>
        )}
      </div>
    </section>
  )
  return expanded ? (
    <dialog
      aria-label="Inspect analysis mesh"
      ref={modal}
      className={styles.modal}
      onClose={() => expand(false)}
    >
      {panel}
    </dialog>
  ) : (
    panel
  )
}
