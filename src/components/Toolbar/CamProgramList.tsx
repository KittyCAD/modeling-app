import type { IElectronAPI } from '@root/interface'
import { useSignals } from '@preact/signals-react/runtime'
import type { KclManager } from '@src/lang/KclManager'
import CamToolpathWorker from '@src/lib/cam/toolpathWorker.ts?worker'
import type {
  CamRun,
  CamToolpath,
  CamToolpathRequest,
  CamToolpathResult,
} from '@src/lib/cam/types'
import { useEffect, useState } from 'react'

const maxProgramBytes = 64 * 1024 * 1024
const maxReportBytes = 64 * 1024

export function CamProgramList({
  electron,
  model,
}: {
  electron: IElectronAPI
  model: KclManager
}) {
  useSignals()
  const latestRun = model.camRun.value
  const generatedRun = latestRun?.sourcePath === model.path ? latestRun : null
  const [savedRuns, setSavedRuns] = useState<CamRun[]>([])
  useEffect(() => {
    if (!electron.listLocalCamRuns) return
    const listRuns = electron.listLocalCamRuns
    let version = 0
    const refresh = () => {
      const request = ++version
      listRuns()
        .then((runs) => {
          if (request === version) setSavedRuns(runs)
        })
        .catch((error: unknown) => {
          if (request === version)
            console.error('Unable to list saved CAM programs.', error)
        })
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      version++
      window.removeEventListener('focus', refresh)
    }
  }, [electron, latestRun?.directory])

  const runs = electron.listLocalCamRuns
    ? savedRuns.filter(
        (run) =>
          !run.sourcePath ||
          electron.path.normalize(run.sourcePath) ===
            electron.path.normalize(model.path)
      )
    : generatedRun
      ? [generatedRun]
      : []
  if (!runs.length) return null
  const scene = model.sceneInfra
  const local = scene.localRendererSignal.value !== null
  const sceneGeneration = model.engineSceneGenerationSignal.value
  const executing = model.isExecutingSignal.value
  return (
    <CamProgramSelect
      key={`${model.path}:${sceneGeneration}`}
      electron={electron}
      runs={runs}
      sceneGeneration={sceneGeneration}
      toolpath={scene.camToolpath}
      disabled={executing || !local}
      message={
        !local
          ? 'Switch to local rendering to preview CAM programs.'
          : undefined
      }
    />
  )
}

function CamProgramSelect({
  electron,
  runs,
  sceneGeneration,
  toolpath,
  disabled,
  message,
}: {
  electron: IElectronAPI
  runs: CamRun[]
  sceneGeneration: CamToolpath['sceneGeneration']
  toolpath: KclManager['sceneInfra']['camToolpath']
  disabled: boolean
  message?: string
}) {
  const [selected, setSelected] = useState('')
  const [load, setLoad] = useState<{ file: string; error?: string }>()
  const run =
    selected &&
    runs.find(({ directory }) => directory === electron.path.dirname(selected))
  const program = run
    ? run.programs.find(({ name }) => name === electron.path.basename(selected))
    : undefined
  const { name, rotateX, rotateY } = program ?? {}
  const reportPaths = program && run ? run.reportPaths : undefined

  useEffect(() => {
    if (!name || rotateX === undefined || rotateY === undefined || disabled)
      return
    let cancelled = false
    let preview: CamToolpath | undefined
    let worker: Worker | undefined
    function fail(error: string) {
      if (!cancelled) setLoad({ file: selected, error })
    }
    electron
      .readFileBounded(selected, maxProgramBytes)
      .then((bytes) => {
        if (cancelled) return
        worker = new CamToolpathWorker()
        worker.onmessage = ({ data }: MessageEvent<CamToolpathResult>) => {
          worker?.terminate()
          if (cancelled) return
          if ('error' in data) {
            fail(data.error)
            return
          }
          if (!data.positions.length) {
            fail('This CAM program contains no motion to preview.')
            return
          }
          preview = {
            sceneGeneration,
            positions: data.positions,
          }
          toolpath.value = preview
          setLoad({ file: selected })
        }
        worker.onerror = () => {
          worker?.terminate()
          fail('Unable to load the CAM toolpath preview.')
        }
        const request: CamToolpathRequest = {
          bytes,
          program: { name, rotateX, rotateY },
        }
        worker.postMessage(
          request,
          bytes.buffer instanceof ArrayBuffer ? [bytes.buffer] : []
        )
      })
      .catch((error: unknown) => {
        worker?.terminate()
        fail(
          error === 'EFBIG'
            ? 'This CAM program is too large to preview.'
            : 'Unable to read the CAM program.'
        )
      })
    return () => {
      cancelled = true
      worker?.terminate()
      if (preview && toolpath.peek() === preview) toolpath.value = null
    }
  }, [
    disabled,
    electron,
    name,
    rotateX,
    rotateY,
    sceneGeneration,
    selected,
    toolpath,
  ])

  const loading = program && !disabled && load?.file !== selected
  const error = !disabled && load?.file === selected ? load.error : undefined
  return (
    <div className="pointer-events-auto mt-2 flex max-w-[min(26rem,85vw)] flex-col gap-1 rounded border b-4 bg-2 p-2 text-2 shadow-md">
      <label className="flex items-center gap-2 text-xs">
        CAM programs
        <select
          className="min-w-0 rounded border b-4 bg-1 px-2 py-1 text-xs"
          value={program ? selected : ''}
          onChange={(event) => {
            setLoad(undefined)
            setSelected(event.target.value)
          }}
        >
          <option value="">Select a program</option>
          {runs.map(({ directory, programs }) => (
            <optgroup
              key={directory}
              label={
                electron.path.basename(directory) === 'gcode'
                  ? electron.path.basename(electron.path.dirname(directory))
                  : electron.path.basename(directory)
              }
            >
              {programs.map(({ name }) => (
                <option key={name} value={electron.path.join(directory, name)}>
                  {name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      {!!reportPaths?.length && (
        <CamRunReport
          key={reportPaths.join('\n')}
          electron={electron}
          paths={reportPaths}
        />
      )}
      {message && <p className="m-0 whitespace-normal text-xs">{message}</p>}
      {loading && (
        <p role="status" className="m-0 text-xs">
          Loading toolpath...
        </p>
      )}
      {error && (
        <p role="alert" className="m-0 whitespace-normal text-xs">
          {error}
        </p>
      )}
    </div>
  )
}

function CamRunReport({
  electron,
  paths,
}: {
  electron: IElectronAPI
  paths: string[]
}) {
  const [expanded, setExpanded] = useState(false)
  const [report, setReport] = useState<{ text: string } | { error: string }>()

  useEffect(() => {
    if (!expanded || report) return
    let cancelled = false
    Promise.all(
      paths.map((path) => electron.readFileBounded(path, maxReportBytes))
    )
      .then((files) => {
        if (cancelled) return
        const decoder = new TextDecoder()
        setReport({
          text: files.map((bytes) => decoder.decode(bytes).trim()).join('\n\n'),
        })
      })
      .catch(() => {
        if (!cancelled) setReport({ error: 'Unable to read the CAM report.' })
      })
    return () => {
      cancelled = true
    }
  }, [electron, expanded, paths, report])

  return (
    <>
      <button
        type="button"
        className="self-start rounded border b-4 bg-1 px-2 py-1 text-xs"
        aria-expanded={expanded}
        onClick={() => {
          if (report && 'error' in report) setReport(undefined)
          setExpanded(!expanded)
        }}
      >
        {expanded ? 'Hide CAM report' : 'View CAM report'}
      </button>
      {expanded &&
        (report ? (
          'text' in report ? (
            <pre className="m-0 max-h-[40vh] overflow-auto whitespace-pre-wrap break-words rounded bg-1 p-2 text-xs">
              {report.text}
            </pre>
          ) : (
            <p className="m-0 text-xs" role="alert">
              {report.error}
            </p>
          )
        ) : (
          <p className="m-0 text-xs" role="status">
            Loading CAM report...
          </p>
        ))}
    </>
  )
}
