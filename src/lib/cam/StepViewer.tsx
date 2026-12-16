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
}: {
  source: Source
  revision?: object
}) {
  const host = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<string | Error>()
  const model = useRef<
    Exclude<ReturnType<typeof mountModel>, Error> | undefined
  >(undefined)
  useEffect(() => {
    const element = host.current
    if (!element) return
    let closed = false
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
          model.current = mounted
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
      model.current?.dispose()
      model.current = undefined
    }
  }, [source, revision])
  return (
    <div className={styles.viewer}>
      <AreaMenu>
        <button
          type="button"
          disabled={!!status}
          onClick={() => model.current?.fit()}
        >
          Fit
        </button>
      </AreaMenu>
      <div className={styles.viewport} ref={host} />
      {status ? (
        <p
          className={styles.message}
          role={status instanceof Error ? 'alert' : 'status'}
        >
          {status instanceof Error ? status.message : status}
        </p>
      ) : (
        <p className={styles.hint}>
          Drag to orbit · Right-drag to pan · Scroll to zoom
        </p>
      )}
    </div>
  )
}
