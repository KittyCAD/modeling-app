import type { IElectronAPI } from '@root/interface'
import { useSignals } from '@preact/signals-react/runtime'
import type { KclManager } from '@src/lang/KclManager'
import { camDisplayText } from '@src/lib/cam/displayText'
import {
  camFaceLinkLabels,
  camPocketFloorIds,
  linkTargetsToDfm,
} from '@src/lib/cam/featureLinks'
import { maxCamReportBytes } from '@src/lib/cam/machiningTime'
import CamToolpathWorker from '@src/lib/cam/toolpathWorker.ts?worker'
import type {
  CamDfmReview,
  CamFaceLink,
  CamRun,
  CamToolpath,
  CamToolpathRequest,
  CamToolpathResult,
} from '@src/lib/cam/types'
import { useEffect, useMemo, useState } from 'react'

const maxProgramBytes = 64 * 1024 * 1024

export function CamProgramList({
  electron,
  model,
}: {
  electron: IElectronAPI
  model: KclManager
}) {
  useSignals()
  const projectPath = model.systemDeps.projectPath.value
  const latestRun = model.camRun.value
  const generatedRun = latestRun?.projectPath === projectPath ? latestRun : null
  const [saved, setSaved] = useState<{ projectPath: string; runs: CamRun[] }>()
  useEffect(() => {
    if (!electron.listLocalCamRuns || !projectPath) return
    const listRuns = electron.listLocalCamRuns
    let version = 0
    const refresh = () => {
      const request = ++version
      listRuns(projectPath)
        .then((runs) => {
          if (request === version) setSaved({ projectPath, runs })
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
  }, [electron, projectPath, generatedRun?.directory])

  const savedRuns = saved?.projectPath === projectPath ? saved.runs : []
  const runs =
    generatedRun &&
    !savedRuns.some(({ directory }) => directory === generatedRun.directory)
      ? [generatedRun, ...savedRuns]
      : savedRuns
  if (!runs.length) return null
  const scene = model.sceneInfra
  const local = scene.localRendererSignal.value !== null
  const sceneGeneration = model.engineSceneGenerationSignal.value
  const executing = model.isExecutingSignal.value
  const edited = model.hasEditsSinceLastExecutionSignal.value
  const review = model.camDfmReview.value
  return (
    <CamProgramSelect
      key={JSON.stringify([projectPath, model.path, sceneGeneration])}
      electron={electron}
      runs={runs}
      modelPath={model.path}
      sceneGeneration={sceneGeneration}
      programRequest={model.camProgramRequest}
      toolpath={scene.camToolpath}
      dfmSelection={model.camDfmSelection}
      disabled={executing || !local}
      review={!executing && !edited && review?.isCurrent() ? review : null}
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
  modelPath,
  sceneGeneration,
  programRequest,
  toolpath,
  dfmSelection,
  disabled,
  review,
  message,
}: {
  electron: IElectronAPI
  runs: CamRun[]
  modelPath: string
  sceneGeneration: CamToolpath['sceneGeneration']
  programRequest: KclManager['camProgramRequest']
  toolpath: KclManager['sceneInfra']['camToolpath']
  dfmSelection: KclManager['camDfmSelection']
  disabled: boolean
  review: CamDfmReview | null
  message?: string
}) {
  const [selected, setSelected] = useState('')
  const [load, setLoad] = useState<{ file: string; error?: string }>()
  useSignals()
  const requested = programRequest.value
  useEffect(() => {
    if (!requested || requested.sceneGeneration !== sceneGeneration) return
    setLoad(undefined)
    setSelected(requested.file)
    if (programRequest.peek() === requested) programRequest.value = null
  }, [programRequest, requested, sceneGeneration])
  const run =
    selected &&
    runs.find(({ directory }) => directory === electron.path.dirname(selected))
  const program = run
    ? run.programs.find(({ name }) => name === electron.path.basename(selected))
    : undefined
  const { name, rotateX, rotateY } = program ?? {}
  const reportPaths = program && run ? run.reportPaths : undefined
  const otherModel =
    run &&
    run.sourcePath &&
    electron.path.normalize(run.sourcePath) !==
      electron.path.normalize(modelPath)

  useEffect(() => {
    if (
      !name ||
      rotateX === undefined ||
      rotateY === undefined ||
      disabled ||
      otherModel
    )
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
    otherModel,
    rotateX,
    rotateY,
    sceneGeneration,
    selected,
    toolpath,
  ])

  const loading = program && !disabled && !otherModel && load?.file !== selected
  const error =
    !disabled && !otherModel && load?.file === selected ? load.error : undefined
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
          {runs.map(({ directory, label, programs }) => (
            <optgroup
              key={directory}
              label={
                label ??
                (electron.path.basename(directory) === 'gcode'
                  ? electron.path.basename(electron.path.dirname(directory))
                  : electron.path.basename(directory))
              }
            >
              {programs.map(({ name, label }) => (
                <option key={name} value={electron.path.join(directory, name)}>
                  {label ?? name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      {run &&
        !otherModel &&
        run.hasFaceTargets &&
        name &&
        electron.linkCamFaces && (
          <CamDfmLinks
            directory={run.directory}
            program={name}
            file={selected}
            dfmSelection={dfmSelection}
            review={review}
            link={electron.linkCamFaces}
          />
        )}
      {run && otherModel && (
        <p className="m-0 text-xs text-2">
          Open {electron.path.basename(run.sourcePath ?? '')} to preview this
          program.
        </p>
      )}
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

function CamDfmLinks({
  directory,
  program,
  file,
  dfmSelection,
  review,
  link,
}: {
  directory: string
  program: string
  file: string
  dfmSelection: KclManager['camDfmSelection']
  review: CamDfmReview | null
  link: NonNullable<IElectronAPI['linkCamFaces']>
}) {
  const [result, setResult] = useState<{
    directory: string
    review: CamDfmReview
    links?: Record<string, CamFaceLink[]>
    error?: string
  }>()
  useEffect(() => {
    if (!review) return
    let cancelled = false
    link(directory, review.archive, camPocketFloorIds(review))
      .then((links) => {
        if (!cancelled && review.isCurrent())
          setResult({ directory, review, links })
      })
      .catch((error: unknown) => {
        if (!cancelled && review.isCurrent()) {
          setResult({
            directory,
            review,
            error:
              error instanceof Error
                ? camDisplayText(error.message)
                : 'Could not link this CAM run to DfM.',
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [directory, link, review])

  const selectedProgram = useMemo(
    () => ({ file, name: program }),
    [file, program]
  )
  const matched = result?.directory === directory && result.review === review
  const linked = useMemo(
    () =>
      linkTargetsToDfm(matched ? (result.links?.[program] ?? []) : [], review),
    [matched, program, result, review]
  )
  useEffect(() => {
    const faceIds = [
      ...new Set(
        linked.flatMap(({ faceId, ids }) =>
          faceId && ids.length ? [faceId] : []
        )
      ),
    ]
    dfmSelection.value = {
      program: selectedProgram,
      target: review && faceIds.length ? { review, faceIds } : undefined,
    }
  }, [dfmSelection, linked, review, selectedProgram])
  useEffect(
    () => () => {
      if (dfmSelection.peek()?.program === selectedProgram)
        dfmSelection.value = null
    },
    [dfmSelection, selectedProgram]
  )

  if (!review)
    return (
      <p className="m-0 text-xs text-2">
        Review a body in DfM to link this program to its features.
      </p>
    )
  if (!matched) {
    return (
      <p role="status" className="m-0 text-xs text-2">
        Matching CAM faces to DfM features…
      </p>
    )
  }
  if (result.error)
    return (
      <p role="alert" className="m-0 text-xs">
        {result.error}
      </p>
    )
  if (!linked.length)
    return (
      <p className="m-0 text-xs text-2">
        This program has no explicit feature-face target.
      </p>
    )

  const single = linked.length === 1 ? linked[0] : undefined
  const description = single?.ids.length
    ? `${camFaceLinkLabels[single.role]} · ${single.ids.join(', ')}`
    : `DfM feature links (${new Set(linked.flatMap(({ ids }) => ids)).size})`
  return (
    <details className="text-xs">
      <summary className="cursor-pointer">{description}</summary>
      <ul className="my-1 max-h-36 overflow-auto pl-4">
        {linked.map(({ stepFace, faceId, ids, role, cutZ }) => (
          <li key={stepFace} title={faceId}>
            STEP Face{stepFace} →{' '}
            {ids.length ? ids.join(', ') : 'No verified DfM feature'}
            {role === 'pocket-overlap' && ` · Feed path at Z${cutZ} mm`}
          </li>
        ))}
      </ul>
    </details>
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
      paths.map((path) => electron.readFileBounded(path, maxCamReportBytes))
    )
      .then((files) => {
        if (cancelled) return
        const decoder = new TextDecoder()
        setReport({
          text: camDisplayText(
            files.map((bytes) => decoder.decode(bytes).trim()).join('\n\n')
          ),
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
