import type { CamExecutor } from '@src/lib/cam/executor'
import type { ExecState } from '@src/lang/wasm'
import type { PlanarFace } from '@src/lib/cam/facing'
import { FacingTool } from '@src/lib/cam/FacingTool'
import { kclFaces } from '@src/lib/cam/faces'
import { useEffect, useRef, useState, useId } from 'react'
import type { StepMesh } from 'occt-import-js'
import type { KclRuntime } from '@src/lib/kcl/execution/runtime'
import { CadViewport } from '@src/lib/cadViewport/CadViewport'
import {
  ToolbarView,
  type ToolbarViewItem,
} from '@src/components/Toolbar/ToolbarView'
import usePlatform from '@src/hooks/usePlatform'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import type { AttachCameraViewport } from '@src/lib/cadViewport/cameraCommands'
import type { CameraShortcutHints } from '@src/lib/cameraViewCommands'
import type { ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { mountModel } from '@src/lib/cam/model'
import StepWorker from '@src/lib/cam/step.worker?worker'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import {
  createCamControls,
  type CamControls,
  type CamAction,
} from '@src/lib/cam/debug'
import styles from './viewer.module.css'

export interface ViewportServices {
  commands: {
    attach: (
      element: HTMLElement,
      read: () => CamControls | undefined
    ) => () => void
    shortcuts: ReadonlySignal<Partial<Record<CamAction, readonly string[]>>>
  }
  wasmPromise?: Promise<ModuleType>
  settings: SettingsRegistryService
  camera: {
    attach: AttachCameraViewport
    shortcuts: ReadonlySignal<CameraShortcutHints>
  }
}

type Source = string | KclRuntime

async function stepBytes(source: Source) {
  if (typeof source === 'string') return new TextEncoder().encode(source)
  const files = await source.exportModel({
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
  viewport: { settings, camera, commands, wasmPromise },
}: {
  source: Source
  revision?: ExecState
  viewport: ViewportServices
  cam: CamExecutor
}) {
  useSignals()
  const platform = usePlatform()
  const id = useId()
  const host = useRef<HTMLCanvasElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<string | Error>()
  const [model, setModel] = useState<ReturnType<typeof mountModel>>()
  const area = useRef<HTMLDivElement>(null)
  const [controls] = useState(createCamControls)
  const equipped = controls.equipped.value
  const shortcuts = commands.shortcuts.value
  useEffect(() => {
    const element = area.current
    if (element && model) return commands.attach(element, () => controls)
  }, [commands, model, controls])
  const [authored, setAuthored] = useState<(PlanarFace | Error)[]>([])

  useEffect(() => {
    const element = host.current
    if (!element) return
    let closed = false
    let current: ReturnType<typeof mountModel> | undefined
    setModel(undefined)
    setAuthored([])
    if (revision && typeof source !== 'string') {
      const ids = cam.requests(revision)
      if (ids.length) {
        controls.equipped.value = true
        void kclFaces(source.exportModel, ids)
          .then((result) => {
            if (closed) return
            const faces = result instanceof Error ? [result] : result
            setAuthored(faces)
          })
          .catch(() => {
            if (!closed)
              setAuthored([new Error('Unable to resolve KCL face geometry.')])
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
          const mounted = mountModel(element, data, settings)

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
  }, [source, revision, cam, settings, controls])
  const tools: ToolbarViewItem[] = [
    {
      id: 'facing',
      title: 'Facing',
      description: 'Preview S-curve passes on a flat face.',
      icon: 'plane',
      status: 'available',
      showTitle: true,
      links: [],
      isActive: equipped,
      hotkey: shortcuts.facing,
      onClick: () => controls.run('facing'),
    },
    {
      id: 'inspect',
      title: 'Inspect',
      icon: 'bug',
      description: 'Step through planner moves and inspect the facing inputs.',
      status: 'available',
      showTitle: true,
      links: [],
      isActive: equipped && controls.inspect.value,
      hotkey: shortcuts.inspect,
      onClick: () => controls.run('inspect'),
    },
    {
      id: 'fit',
      icon: 'viewFrame',
      title: 'Fit',
      description: 'Fit the entire model in the viewport.',
      status: 'available',
      showTitle: true,
      links: [],
      onClick: () =>
        void model?.viewControls.sceneInfra.camControls.zoomToFit({
          padding: 0.1,
        }),
    },
  ]
  return (
    <div ref={area} className={styles.viewer}>
      <div className={styles.stage}>
        <div className="toolbar-container pointer-events-none relative z-[19] shrink-0">
          <ToolbarView
            mode="cam"
            label="CAM tools"
            items={tools}
            platform={platform}
            disabled={!model}
            idPrefix={id}
          />
        </div>
        <CadViewport
          viewport={viewport}
          resource={model}
          attach={camera.attach}
          shortcuts={camera.shortcuts.value}
          preferences={model?.preferences.localRenderer.value}
          pickingEnabled={!!model}
          planes={hiddenPlanes}
          surface={
            <canvas
              className="absolute inset-0 h-full w-full touch-none"
              ref={host}
              aria-label="STEP model"
              onKeyDown={(event) => {
                if (
                  equipped &&
                  event.key === 'Escape' &&
                  !event.defaultPrevented
                ) {
                  event.stopPropagation()
                  controls.equipped.value = false
                }
              }}
              onContextMenu={(e) => e.preventDefault()}
            />
          }
        >
          {status && (
            <p
              className={styles.message}
              role={status instanceof Error ? 'alert' : 'status'}
            >
              {status instanceof Error ? status.message : status}
            </p>
          )}
        </CadViewport>
      </div>
      {model && equipped && (
        <FacingTool
          settings={settings}
          wasmPromise={wasmPromise}
          runtime={typeof source === 'string' ? undefined : source}
          model={model}
          cam={cam}
          authored={authored}
          controls={controls}
          shortcuts={shortcuts}
          onClose={() => {
            controls.equipped.value = false
          }}
        />
      )}
    </div>
  )
}
const hiddenPlanes = { xy: false, xz: false, yz: false }
