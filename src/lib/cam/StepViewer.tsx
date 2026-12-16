import type { CamExecutor } from '@src/lib/cam/executor'
import type { ExecState } from '@src/lang/wasm'
import type { PlanarFace } from '@src/lib/cam/facing'
import { FacingTool } from '@src/lib/cam/FacingTool'
import { kclFaces } from '@src/lib/cam/faces'
import { useEffect, useRef, useState } from 'react'
import type { StepMesh } from 'occt-import-js'
import type { KclRuntime } from '@src/lib/kcl/execution/runtime'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { mountModel } from '@src/lib/cam/model'
import StepWorker from '@src/lib/cam/step.worker?worker'
import styles from './viewer.module.css'

type Source = string | KclRuntime['exportModel']

async function stepBytes(source: Source) {
  if (typeof source === 'string') return new TextEncoder().encode(source)
  const files = await source({
    type: 'step',
    schema: 'ap242',
    units: 'mm',
    coords: {
      forward: { axis: 'y', direction: 'negative' },
      up: { axis: 'z', direction: 'positive' },
    },
  })
  const step = files?.find((file) => /\.st(ep|p)$/i.test(file.name))
  if (!step?.contents.length) return new Error('KCL produced no STEP file.')
  return step.contents
}

export default function StepViewer({
  source,
  revision,
  cam,
}: {
  source: Source
  revision?: ExecState
  cam: CamExecutor
}) {
  const host = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<string | Error>()
  const [model, setModel] =
    useState<Exclude<ReturnType<typeof mountModel>, Error>>()
  const [equipped, setEquipped] = useState(false)
  const [selection, select] = useState<PlanarFace | Error>()
  const [authored, setAuthored] = useState<(PlanarFace | Error)[]>([])
  const down = useRef<{ x: number; y: number } | undefined>(undefined)
  useEffect(() => {
    const element = host.current
    if (!element) return
    let closed = false
    let current: Exclude<ReturnType<typeof mountModel>, Error> | undefined
    setModel(undefined)
    setAuthored([])
    select(undefined)
    if (revision && typeof source !== 'string') {
      const ids = cam.requests(revision)
      if (ids.length) {
        setEquipped(true)
        void kclFaces(source, ids)
          .then((result) => {
            if (closed) return
            const faces = result instanceof Error ? [result] : result
            setAuthored(faces)
            select(faces[0])
          })
          .catch(() => {
            if (!closed)
              select(new Error('Unable to resolve KCL face geometry.'))
          })
      }
    }
    let worker: Worker | undefined
    const fail = (cause: unknown) => {
      worker?.terminate()
      if (!closed)
        setStatus(cause instanceof Error ? cause : new Error(String(cause)))
    }
    const load = async () => {
      setStatus(
        typeof source === 'string' ? 'Reading STEP…' : 'Exporting STEP…'
      )
      const bytes = await stepBytes(source)
      if (closed) return
      if (bytes instanceof Error) return fail(bytes)
      if (!bytes.length) return fail('This STEP file is empty.')
      setStatus('Building STEP preview…')
      worker = new StepWorker()
      worker.onerror = () => fail(new Error('Unable to load the STEP reader.'))
      worker.onmessage = ({ data }: MessageEvent<StepMesh[] | string>) => {
        worker?.terminate()
        if (closed) return
        if (typeof data === 'string') return fail(data)
        try {
          const mounted = mountModel(element, data)
          if (mounted instanceof Error) return fail(mounted)
          current = mounted
          setModel(mounted)
          setStatus(undefined)
        } catch (error) {
          fail(error)
        }
      }
      worker.postMessage(bytes)
    }
    void load().catch(fail)
    return () => {
      closed = true
      worker?.terminate()
      current?.dispose()
    }
  }, [source, revision, cam])
  return (
    <div className={styles.viewer}>
      <AreaMenu>
        <button
          type="button"
          aria-pressed={equipped}
          className={equipped ? 'bg-primary text-white' : ''}
          onClick={() => setEquipped(!equipped)}
        >
          Facing
        </button>
        <button type="button" disabled={!!status} onClick={() => model?.fit()}>
          Fit
        </button>
      </AreaMenu>
      <div
        className={styles.viewport}
        ref={host}
        onPointerDown={(e) => {
          down.current =
            e.button === 0 ? { x: e.clientX, y: e.clientY } : undefined
        }}
        onPointerUp={(e) => {
          const start = down.current
          down.current = undefined
          if (
            equipped &&
            model &&
            start &&
            Math.hypot(e.clientX - start.x, e.clientY - start.y) < 4
          )
            select(model.pick(e.clientX, e.clientY))
        }}
      />
      {model && equipped && (
        <FacingTool
          model={model}
          cam={cam}
          authored={authored}
          selection={selection}
          select={select}
        />
      )}
      {status ? (
        <p
          className={styles.message}
          role={status instanceof Error ? 'alert' : 'status'}
        >
          {status instanceof Error ? status.message : status}
        </p>
      ) : equipped ? null : (
        <p className={styles.hint}>
          Drag to orbit · Right-drag to pan · Scroll to zoom
        </p>
      )}
    </div>
  )
}
