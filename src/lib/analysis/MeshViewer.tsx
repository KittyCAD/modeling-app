import { useEffect, useState, useRef, useMemo } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { Services } from '@src/lib/analysis/AnalysisArea'
import type { MeshFiles, ProjectReport } from '@src/lib/analysis/reports'
import {
  displayValue,
  fields,
  flowFields,
  isFlowField,
  structuralFields,
  type FlowField,
  palette,
  readRanges,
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
import { closeOnEscape } from '@src/lib/analysis/closeOnEscape'
import styles from './MeshViewer.module.css'

type Props = MeshControls & {
  files: MeshFiles
  onUnavailable: () => void
  report?: ProjectReport
  actor?: ZookeeperManagerActor
  job: string
  title: string
  subtitle: string
  opening: OpenProjectSession
  operations: Services['operations']
}

function useStoredAsset(
  report: ProjectReport | undefined,
  name: string,
  enabled = true
) {
  const [result, setResult] = useState<{
    report: ProjectReport
    name: string
    data?: Uint8Array
  }>()
  const local = enabled && report?.assets.some((entry) => entry.name === name)
  useEffect(() => {
    if (!local || !report) {
      return
    }
    let current = true
    void report.readAsset(name).then(
      (data) => {
        if (current) {
          setResult({ report, name, data })
        }
      },
      () => {
        if (current) {
          setResult({ report, name })
        }
      }
    )
    return () => {
      current = false
    }
  }, [report, name, local])
  if (!local || !report) {
    return
  }
  if (result?.report !== report || result.name !== name) {
    return { status: 'loading' as const }
  }
  return result.data?.length
    ? { data: result.data }
    : { status: 'error' as const }
}

export default function MeshViewer({
  files,
  onUnavailable,
  report,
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
  const available = (name: string) =>
    files.has(name) || report?.assets.some((entry) => entry.name === name)
  const [ranges, setRanges] = useState<Ranges | null>()
  const [invalid, setInvalid] = useState<Partial<Record<FlowField, boolean>>>(
    {}
  )
  const hasSurface = (key: string) => !!available(key + '.obj')
  const usableFlow = (key: FlowField) => hasSurface(key) && !invalid[key]
  const hasStructural = structuralFields.some(hasSurface)
  const flow =
    flowFields.some(hasSurface) ||
    (!hasStructural && !!(ranges?.pressure || ranges?.velocity))
  const flowField =
    settings.flowField && usableFlow(settings.flowField)
      ? settings.flowField
      : flowFields.find(usableFlow)
  const structuralField =
    preferred && (hasSurface(preferred) || available('fields.vtu'))
      ? preferred
      : hasSurface('displacement') && !hasSurface('von_mises')
        ? 'displacement'
        : 'von_mises'
  const field = flowField ?? structuralField
  const hasVolume =
    !flow &&
    !!available('fields.vtu') &&
    (hasStructural || ranges !== undefined)
  useEffect(() => {
    if (flow && !flowField) {
      onUnavailable()
    }
  }, [flow, flowField, onUnavailable])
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
  const local = useStoredAsset(report, name)
  const data = local?.data ?? item?.file.data
  const ref = item?.file.attachment_ref
  const status = local?.status ?? item?.fetch?.status
  const vtu = files.get('fields.vtu')
  const [cut, setCut] = useState<Cut>()
  const [scale, warp] = useState(0)
  const [volume, setVolume] = useState<Volume | null>()
  const useVolume = hasVolume && (expanded || !available(name))
  const localVolume = useStoredAsset(report, 'fields.vtu', useVolume)
  const full = useVolume && volume
  const showFields = !!flowField || hasStructural || !!full
  const range = (full && full.ranges[structuralField]) || ranges?.[field]
  const surface = useMemo(
    () =>
      full
        ? surfaceFor(
            full,
            structuralField,
            expanded ? scale : 0,
            expanded ? cut : undefined
          )
        : undefined,
    [full, structuralField, scale, cut, expanded]
  )
  const fieldData = localVolume?.data ?? vtu?.file.data
  const fieldRef = vtu?.file.attachment_ref
  const fieldStatus = localVolume?.status ?? vtu?.fetch?.status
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
    let worker: Worker | undefined
    try {
      worker = new Worker(new URL('./volume.worker.ts', import.meta.url), {
        type: 'module',
      })
      worker.onmessage = ({ data }: MessageEvent<Volume | null>) => {
        if (!data && !hasStructural) {
          onUnavailable()
        } else {
          setVolume(data)
        }
      }
      worker.onerror = () => setVolume(null)
      const input = Uint8Array.from(fieldData)
      worker.postMessage(input, [input.buffer])
    } catch {
      setVolume(null)
    }
    return () => worker?.terminate()
  }, [useVolume, fieldData, volume, hasStructural, onUnavailable])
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
    const ranges = report?.assets.some((entry) => entry.name === 'summary.json')
      ? report
          .readAsset('summary.json')
          .then((data) => readRanges(new TextDecoder().decode(data), job))
      : resultRanges(opening, operations, job, cancel.signal)
    void ranges
      .then((result) => {
        if (!cancel.signal.aborted) {
          setRanges(result ?? null)
        }
      })
      .catch(() => {
        if (!cancel.signal.aborted) {
          setRanges(null)
        }
      })
    return () => cancel.abort()
  }, [opening, operations, job, report])
  useEffect(() => {
    if (expanded) modal.current?.showModal()
    if (!showFields || !canvas.current) return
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
  }, [expanded, showFields])
  useEffect(() => {
    const source = surface ?? (data?.length ? data : undefined)
    if (flowField && local?.status === 'error') {
      setInvalid((prior) => ({ ...prior, [flowField]: true }))
      return
    }
    if (!source || !view.current) return
    try {
      if (!view.current.show(source, range)) {
        fail(false)
        return
      }
    } catch {
      // A malformed surface must not prevent using the other field.
    }
    if (flowField) {
      setInvalid((prior) => ({ ...prior, [flowField]: true }))
    } else {
      fail(true)
    }
  }, [data, surface, range, expanded, flowField, local?.status])
  useEffect(() => {
    if (showFields) {
      view.current?.setWireframe(wireframe)
    }
  }, [wireframe, expanded, showFields])
  const ready = !!surface || !!data?.length
  const volumeStatus = useVolume && !full && (
    <div role="status" className="p-2 text-center text-2">
      {volume === null ? (
        'Could not load solver fields. Check the file format and size, then refresh.'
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
        'Solver fields unavailable. Refresh after the file is saved.'
      )}
    </div>
  )
  if (!showFields) {
    return volumeStatus || <output>Opening 3D results…</output>
  }
  const toolbar = (
    <div className={styles.fields}>
      {(flow ? flowFields : structuralFields).map((key) => (
        <button
          type="button"
          key={key}
          aria-pressed={field === key}
          disabled={
            isFlowField(key) ? !usableFlow(key) : !hasSurface(key) && !hasVolume
          }
          onClick={() =>
            onSettingsChange(
              isFlowField(key)
                ? { ...settings, flowField: key }
                : { ...settings, field: key }
            )
          }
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
        {(failed || (!ready && !(useVolume && !available(name)))) && (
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
              'Mesh unavailable. Refresh after the mesh is saved.'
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
      {volumeStatus}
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
      onKeyDown={closeOnEscape}
    >
      {panel}
    </dialog>
  ) : (
    panel
  )
}
