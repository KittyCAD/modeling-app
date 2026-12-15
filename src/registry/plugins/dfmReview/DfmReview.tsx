import { effect } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import type { KclManager } from '@src/lang/KclManager'
import { camDisplayText } from '@src/lib/cam/displayText'
import { generateReviewedCam, isCamExportRunning } from '@src/lib/cam/generate'
import type { CamDfmSelection } from '@src/lib/cam/types'
import {
  type DfmFeatureRequest,
  dfmFeatureGroupLabel,
} from '@src/lib/dfm/featureSelection'
import { EngineConnectionManagerEvents } from '@src/lib/engineConnection/utils'
import { reportRejection, trap } from '@src/lib/trap'
import { uuidv4 } from '@src/lib/utils'
import type { Selections } from '@src/machines/modelingSharedTypes'
import type { EngineSceneViewExtensionProps } from '@src/registry/contracts/engineScene'
import toast from 'react-hot-toast'
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  DFM_CANCEL_CHANNEL,
  DFM_RUN_CHANNEL,
  type DfmCancelRequest,
  type DfmRunRequest,
  type DfmRunResult,
} from './ipc'
import {
  type DfmBucket,
  type ReportRow,
  type ReportTab,
  type ReviewReports,
  dfmFaceColors,
  dfmFocusFaces,
  dfmGeometryRows,
  dfmGroupId,
  dfmSections,
  featureFaceColors,
  parseReviewReports,
  reportFaceIndex,
  reportLegends,
} from './reports'
import {
  captureReviewScene,
  exportReviewBody,
  isReviewSceneCurrent,
  listBodyIds,
  liveBodyChildren,
  selectedBodyId,
} from './scene'

const tabs: ReadonlyArray<{ id: ReportTab; label: string }> = [
  { id: 'features', label: 'Features' },
  { id: 'dfm', label: 'DfM' },
]
const buttonStyle =
  'rounded border b-4 bg-2 px-2.5 py-1 text-sm text-1 hover:bg-3 disabled:opacity-50'
// Text-to-CAD's default limit for a JSON attachment.
const maxZookeeperReportBytes = 64 * 1024
const rowStyle =
  'w-full rounded px-1.5 py-2 text-left text-xs hover:bg-2 aria-pressed:bg-3 disabled:cursor-default disabled:hover:bg-transparent'
const noFaceColors: ReadonlyMap<string, string> = new Map()

type ReviewRun = {
  requestId: string
  scene: NonNullable<ReturnType<typeof captureReviewScene>>
  runningWorker: boolean
}
type CachedReview = {
  scene: ReviewRun['scene']
  bodyIds: string[]
  bodyId: string
  archive: string
  reports: ReviewReports
}
// The modeling overlay can unmount the pane while the editor stays open.
const cachedReviews = new WeakMap<KclManager, CachedReview>()

type ReportGroup = { id: string; label: string; rows: ReportRow[] }

type ReportFocus =
  | { row: ReportRow }
  | { group: ReportGroup }
  | { features: ReportRow[] }
  | { cam: CamDfmSelection; rows: ReportRow[]; faceIds: string[] }

type Status =
  | { loading: true }
  | { message: string }
  | { reports: ReviewReports; run: ReviewRun; archive: string }

export function DfmReview({
  modelingState,
  modelingSend,
  prepareZookeeperDraft,
}: EngineSceneViewExtensionProps & {
  prepareZookeeperDraft?: (
    editor: KclManager,
    prompt: string,
    files: File[],
    isCurrent: () => boolean
  ) => Error | undefined
}) {
  useSignals()
  const {
    kclManager,
    engineCommandManager: engine,
    wasmInstance,
  } = modelingState.context
  const [open, setOpen] = useState(false)
  const [bodies, setBodies] = useState<string[]>([])
  const [body, setBody] = useState<string>()
  const [status, setStatus] = useState<Status>({ message: '' })
  const [tab, setTab] = useState<ReportTab>('features')
  const [focus, setFocus] = useState<ReportFocus>()
  const [disclosure, setDisclosure] = useState<string[]>()
  const [sectionDisclosure, setSectionDisclosure] = useState<
    Partial<Record<DfmBucket, boolean>>
  >({})
  const [ruleDisclosure, setRuleDisclosure] = useState<Record<string, boolean>>(
    {}
  )
  const [showAllColors, setShowAllColors] = useState(false)
  const [located, setLocated] = useState<{ id: string; face: string }>()
  const [engineReady, setEngineReady] = useState(engine.isReady)
  const activeRun = useRef<ReviewRun | undefined>(undefined)
  const selection = useRef<Selections | undefined>(undefined)
  const releasePicking = useRef<(() => void) | undefined>(undefined)
  const rowToReveal = useRef<HTMLButtonElement>(null)
  const launcher = useRef<HTMLButtonElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  const restoreLauncherFocus = useRef(false)
  const lastCamProgram = useRef<CamDfmSelection['program'] | undefined>(
    undefined
  )
  const dismissedCamProgram = useRef<CamDfmSelection['program'] | undefined>(
    undefined
  )
  const appliedCamSelection = useRef<CamDfmSelection | null>(null)
  const camSelection = kclManager.camDfmSelection.value
  const featureRequest = kclManager.dfmFeatureRequest.value
  const startedFeatureRequest = useRef<DfmFeatureRequest | null>(null)
  const id = useId()
  const blockedReason = !engineReady
    ? 'Waiting for the modeling engine.'
    : kclManager.isExecutingSignal.value
      ? 'Wait for the model to finish rendering.'
      : kclManager.hasErrors()
        ? 'Fix any KCL errors, then render the model to run reports.'
        : kclManager.hasEditsSinceLastExecutionSignal.value
          ? 'Render your changes to run reports.'
          : undefined
  const ready = !blockedReason
  const statusMessage =
    blockedReason ?? ('message' in status ? status.message : undefined)

  const releaseSelection = useCallback(() => {
    const ownedSelection = selection.current
    selection.current = undefined
    const state = kclManager.modelingState
    if (
      ownedSelection &&
      engine.isReady &&
      state?.matches('idle') &&
      state.context.selectionRanges === ownedSelection
    ) {
      modelingSend({
        type: 'Set selection',
        data: {
          selectionType: 'completeSelection',
          selection: { graphSelections: [], otherSelections: [] },
        },
      })
    }
  }, [engine, kclManager, modelingSend])

  const clearRun = useCallback(() => {
    kclManager.sceneInfra.localRenderer?.setFaceColors(noFaceColors)
    const run = activeRun.current
    activeRun.current = undefined
    if (run?.runningWorker) {
      const request: DfmCancelRequest = { requestId: run.requestId }
      window.electron?.pluginIpc
        .invoke(DFM_CANCEL_CHANNEL, request)
        .catch(reportRejection)
    }
    releasePicking.current?.()
    releaseSelection()
  }, [kclManager, releaseSelection])

  const clearFocus = useCallback(() => {
    releaseSelection()
    setFocus(undefined)
    setLocated(undefined)
  }, [releaseSelection])

  useEffect(() => {
    const invalidate = (message: string) => {
      if (!activeRun.current) return
      clearRun()
      setFocus(undefined)
      setLocated(undefined)
      setStatus({ message })
    }
    const stopObserving = effect(() => {
      const executing = kclManager.isExecutingSignal.value
      const edited = kclManager.hasEditsSinceLastExecutionSignal.value
      const revision = kclManager.execStateSignal.value
      const generation = kclManager.engineSceneGenerationSignal.value
      const path = kclManager.path
      const changed = (scene: ReviewRun['scene']) =>
        executing ||
        edited ||
        revision !== scene.revision ||
        generation !== scene.generation ||
        path !== scene.path
      const cached = cachedReviews.get(kclManager)
      if (cached && changed(cached.scene)) {
        cachedReviews.delete(kclManager)
        kclManager.camDfmReview.value = null
      }
      const run = activeRun.current
      if (run && changed(run.scene))
        invalidate('Model changed. Run reports again.')
    })
    const offline = () => {
      cachedReviews.delete(kclManager)
      kclManager.camDfmReview.value = null
      setEngineReady(false)
      invalidate('Engine connection changed. Run reports again.')
    }
    const connected = (event: Event) => {
      if (event instanceof CustomEvent && event.detail === engine.connection) {
        setEngineReady(engine.isReady)
      }
    }
    engine.addEventListener(EngineConnectionManagerEvents.Offline, offline)
    engine.addEventListener(
      EngineConnectionManagerEvents.WebsocketClosed,
      offline
    )
    window.addEventListener(EngineConnectionManagerEvents.SceneReady, connected)
    setEngineReady(engine.isReady)
    return () => {
      stopObserving()
      engine.removeEventListener(EngineConnectionManagerEvents.Offline, offline)
      engine.removeEventListener(
        EngineConnectionManagerEvents.WebsocketClosed,
        offline
      )
      window.removeEventListener(
        EngineConnectionManagerEvents.SceneReady,
        connected
      )
      clearRun()
    }
  }, [clearRun, engine, kclManager])

  const runReports = useCallback(
    async (requestedBody?: string, refresh = false) => {
      const scene = captureReviewScene(kclManager, engine)
      const ipc = window.electron?.pluginIpc
      const priorSelection = modelingState.context.selectionRanges
      clearRun()
      setFocus(undefined)
      setLocated(undefined)
      setDisclosure(undefined)
      setSectionDisclosure({})
      setRuleDisclosure({})
      setStatus({ loading: true })
      kclManager.camDfmReview.value = null
      if (!ipc || !scene) {
        setStatus({
          message: 'Wait for a valid model and an active engine connection.',
        })
        return
      }

      const run: ReviewRun = {
        requestId: uuidv4(),
        scene,
        runningWorker: false,
      }
      activeRun.current = run
      const ownsRun = () =>
        activeRun.current === run && isReviewSceneCurrent(run.scene)
      const showError = (message: string) => {
        activeRun.current = undefined
        setStatus({ message })
      }
      const showReports = (reports: ReviewReports, archive: string) => {
        kclManager.camDfmReview.value = {
          archive,
          features: reports.rows.features,
          isCurrent: () => isReviewSceneCurrent(scene),
        }
        setStatus({ reports, run, archive })
      }
      try {
        const saved = cachedReviews.get(kclManager)
        const cached =
          saved &&
          saved.scene.engine === engine &&
          isReviewSceneCurrent(saved.scene)
            ? saved
            : undefined
        if (!cached) cachedReviews.delete(kclManager)
        const bodyIds = cached?.bodyIds ?? (await listBodyIds(engine, ownsRun))
        if (!ownsRun()) return
        if (!bodyIds) {
          showError('Could not read the solid bodies in this model.')
          return
        }
        setBodies(bodyIds)
        let target = requestedBody
        if (!target || !bodyIds.includes(target)) {
          target = await selectedBodyId(
            engine,
            bodyIds,
            priorSelection,
            scene.revision.artifactGraph
          )
          if (
            !target &&
            !priorSelection.graphSelections.length &&
            !priorSelection.otherSelections.length
          ) {
            target = cached?.bodyId
          }
        }
        if (!ownsRun()) return
        setBody(target)
        if (!target) {
          showError(
            bodyIds.length
              ? 'Select a body to run reports.'
              : 'This model has no solid body to review.'
          )
          return
        }
        if (!refresh && cached?.bodyId === target) {
          showReports(cached.reports, cached.archive)
          return
        }
        const archive = await exportReviewBody(engine, target)
        if (!ownsRun()) return
        if (archive instanceof Error) {
          showError(archive.message)
          return
        }
        run.runningWorker = true
        const request: DfmRunRequest = {
          requestId: run.requestId,
          archive,
        }
        const response = await ipc.invoke<DfmRunResult>(
          DFM_RUN_CHANNEL,
          request
        )
        run.runningWorker = false
        if (!ownsRun()) return
        if (!response.ok) {
          showError(response.error)
          return
        }
        const children = await liveBodyChildren(engine, target)
        if (!ownsRun()) return
        const reports =
          children instanceof Error
            ? children
            : parseReviewReports(response, children)
        if (reports instanceof Error) {
          showError(reports.message)
          return
        }
        cachedReviews.set(kclManager, {
          scene,
          bodyIds,
          bodyId: target,
          reports,
          archive,
        })
        showReports(reports, archive)
      } catch (failure) {
        if (ownsRun()) {
          showError(
            failure instanceof Error
              ? failure.message
              : 'Could not run DfM reports.'
          )
        }
      }
    },
    [clearRun, engine, kclManager, modelingState]
  )

  const reports = 'reports' in status ? status.reports : undefined
  const displayedRun = 'reports' in status ? status.run : undefined

  const sendFaceSelection = useCallback(
    (faceIds: string[]) => {
      if (!faceIds.length) {
        releaseSelection()
        return
      }
      const nextSelection: Selections = {
        graphSelections: faceIds.map((face_id) => ({
          entityRef: { type: 'face', face_id },
        })),
        otherSelections: [],
      }
      selection.current = nextSelection
      modelingSend({
        type: 'Set selection',
        data: { selectionType: 'completeSelection', selection: nextSelection },
      })
    },
    [modelingSend, releaseSelection]
  )

  useEffect(() => {
    const program = camSelection?.program
    if (lastCamProgram.current === program) return
    lastCamProgram.current = program
    if (!program) return
    setOpen(true)
    setTab('features')
    if (!open && ready) {
      runReports(cachedReviews.get(kclManager)?.bodyId).catch(reportRejection)
    }
  }, [camSelection, kclManager, open, ready, runReports])

  useEffect(() => {
    if (focus && 'cam' in focus && focus.cam !== camSelection) clearFocus()
    const target = camSelection?.target
    if (
      !open ||
      !ready ||
      !target ||
      dismissedCamProgram.current === camSelection.program ||
      appliedCamSelection.current === camSelection ||
      kclManager.camDfmReview.peek() !== target.review ||
      !displayedRun ||
      activeRun.current !== displayedRun ||
      !isReviewSceneCurrent(displayedRun.scene)
    )
      return
    const faceIds = new Set(target.faceIds)
    const matchedRows = reports?.rows.features.filter((row) =>
      row.targetFaceIds?.some((face) => faceIds.has(face))
    )
    if (!matchedRows?.length) return
    appliedCamSelection.current = camSelection
    setTab('features')
    setLocated(undefined)
    setDisclosure([...new Set(matchedRows.map((row) => row.category))])
    setFocus({ cam: camSelection, rows: matchedRows, faceIds: target.faceIds })
    sendFaceSelection(target.faceIds)
  }, [
    camSelection,
    clearFocus,
    displayedRun,
    focus,
    kclManager,
    open,
    ready,
    reports,
    sendFaceSelection,
  ])

  useEffect(() => {
    if (!featureRequest) return
    if (!featureRequest.isCurrent()) {
      featureRequest.finish({
        status: 'unavailable',
        message:
          'The active model changed before DfM Review could select features.',
      })
      return
    }
    const { selector } = featureRequest
    const showingCurrentReports =
      reports &&
      displayedRun &&
      activeRun.current === displayedRun &&
      isReviewSceneCurrent(displayedRun.scene)
    if (startedFeatureRequest.current !== featureRequest) {
      startedFeatureRequest.current = featureRequest
      dismissedCamProgram.current = camSelection?.program
      setOpen(true)
      setTab('features')
      setShowAllColors(false)
      clearFocus()
      if (ready && !showingCurrentReports && !('loading' in status)) {
        runReports(body ?? cachedReviews.get(kclManager)?.bodyId).catch(
          reportRejection
        )
        return
      }
    }
    if (!open) return
    if (!selector) {
      featureRequest.finish({ status: 'opened' })
      return
    }
    if (
      blockedReason ||
      (!showingCurrentReports && 'message' in status && status.message)
    ) {
      featureRequest.finish({
        status: 'unavailable',
        message: blockedReason ?? ('message' in status ? status.message : ''),
      })
      return
    }
    if (!showingCurrentReports) return

    const ids = 'ids' in selector ? new Set(selector.ids) : undefined
    const category = 'category' in selector ? selector.category : undefined
    const selectedRows = reports.rows.features.filter(
      (row) =>
        row.faceIds.length &&
        (ids ? ids.has(row.id) : row.category === category)
    )
    if (!selectedRows.length || (ids && selectedRows.length !== ids.size)) {
      featureRequest.finish({
        status: 'unavailable',
        message: ids
          ? 'One or more requested feature IDs have no selectable faces in this DfM review.'
          : `No selectable ${dfmFeatureGroupLabel(category ?? '').toLowerCase()} were found in this DfM review.`,
      })
      return
    }
    setTab('features')
    setDisclosure([...new Set(selectedRows.map((row) => row.category))])
    setFocus(
      category
        ? {
            group: {
              id: category,
              label: dfmFeatureGroupLabel(category),
              rows: selectedRows,
            },
          }
        : { features: selectedRows }
    )
    sendFaceSelection([
      ...new Set(selectedRows.flatMap(({ faceIds }) => faceIds)),
    ])
    featureRequest.finish({
      status: 'selected',
      ids: selectedRows.map(({ id }) => id),
    })
  }, [
    blockedReason,
    body,
    camSelection?.program,
    clearFocus,
    displayedRun,
    featureRequest,
    kclManager,
    open,
    ready,
    reports,
    runReports,
    sendFaceSelection,
    status,
  ])

  useEffect(
    () => () => {
      const request = kclManager.dfmFeatureRequest.peek()
      if (request && startedFeatureRequest.current === request) {
        request.finish({
          status: 'unavailable',
          message: 'DfM Review closed before the selection completed.',
        })
      }
    },
    [kclManager]
  )

  async function generateFeatureCam(group: ReportGroup) {
    const generate = window.electron?.runFeatureCam
    if (!generate || !('reports' in status) || isCamExportRunning.peek()) return
    if (
      activeRun.current !== status.run ||
      !isReviewSceneCurrent(status.run.scene)
    ) {
      toast.error('The model changed. Refresh the DfM report and try again.')
      return
    }
    const features = group.rows.flatMap((row) => (row.cam ? [row.cam] : []))
    if (!features.length) return
    const toastId = toast.loading(`Generating CAM for ${group.label}…`)
    try {
      const run = await generateReviewedCam(
        generate,
        kclManager,
        {
          archive: status.archive,
          label: group.label,
          sourcePath: status.run.scene.path,
          features,
        },
        () => isReviewSceneCurrent(status.run.scene)
      )
      const completed = run.completedFeatures ?? features.length
      const message =
        completed < features.length
          ? `Generated CAM for ${completed} of ${features.length} features. See the CAM report.`
          : `CAM ready for ${group.label}.`
      toast.success(message, { id: toastId })
    } catch (error) {
      toast.error(
        error instanceof Error
          ? camDisplayText(error.message)
          : 'Could not generate feature CAM.',
        { id: toastId }
      )
    }
  }
  function draftZookeeperReview() {
    if (!reports || !displayedRun || !prepareZookeeperDraft) return
    if (
      activeRun.current !== displayedRun ||
      !isReviewSceneCurrent(displayedRun.scene)
    ) {
      trap(
        new Error('The model changed. Refresh the DfM report and try again.')
      )
      return
    }

    const file = new File(
      [JSON.stringify(reports.dfmReport)],
      `dfm-report-${uuidv4().slice(0, 8)}.json`,
      { type: 'application/json' }
    )
    if (file.size > maxZookeeperReportBytes) {
      trap(new Error('This DfM report is too large to attach to Zookeeper.'))
      return
    }

    const prompt = `Review the attached DfM report (${file.name}). Show the highest-priority decisions and ask about design intent where it affects a recommendation. Keep the model unchanged.`
    trap(
      prepareZookeeperDraft(kclManager, prompt, [file], () =>
        isReviewSceneCurrent(displayedRun.scene)
      )
    )
  }

  const rows = reports?.rows[tab]
  const localRenderer = kclManager.sceneInfra.localRenderer
  const featureRows = reports?.rows.features
  const featureGroups = useMemo(() => {
    const grouped = new Map<string, ReportRow[]>()
    for (const row of featureRows ?? []) {
      const members = grouped.get(row.category)
      if (members) members.push(row)
      else grouped.set(row.category, [row])
    }
    return grouped
  }, [featureRows])
  const dfmRows = reports?.rows.dfm
  const sections = useMemo(() => dfmSections(dfmRows ?? []), [dfmRows])
  const faceIndex = useMemo(
    () =>
      rows &&
      reportFaceIndex(
        tab === 'dfm'
          ? dfmGeometryRows(
              sections.flatMap(({ groups }) =>
                groups.flatMap(({ rows }) => rows)
              )
            )
          : rows
      ),
    [rows, sections, tab]
  )
  const dfmLabels = useMemo(() => {
    const labelsByRow = new Map<ReportRow, string>()
    for (const section of sections) {
      for (const group of section.groups) {
        const labels = group.rows.map(
          (row) => row.dfm?.approach || row.detail || row.title
        )
        const counts = new Map<string, number>()
        for (const label of labels)
          counts.set(label, (counts.get(label) ?? 0) + 1)
        group.rows.forEach((row, index) => {
          const label = labels[index]
          labelsByRow.set(
            row,
            counts.get(label) === 1 ? label : `Finding ${index + 1} · ${label}`
          )
        })
      }
    }
    return labelsByRow
  }, [sections])
  const defaultGroup =
    featureRows?.find((row) => row.faceIds.length)?.category ??
    featureRows?.[0]?.category
  const selectedRow = focus && 'row' in focus ? focus.row : undefined
  const selectedGroup = focus && 'group' in focus ? focus.group : undefined
  const camFocus = focus && 'cam' in focus ? focus : undefined
  const selectedFeatures =
    focus && 'features' in focus ? focus.features : undefined

  const revealRow = useCallback(
    (row: ReportRow) => {
      if (tab === 'features') {
        setDisclosure([row.category])
        return
      }
      if (row.dfm) {
        const { bucket, rule } = row.dfm
        setSectionDisclosure((open) => ({ ...open, [bucket]: true }))
        setRuleDisclosure((open) => ({
          ...open,
          [dfmGroupId(bucket, rule)]: true,
        }))
      }
    },
    [tab]
  )

  useLayoutEffect(() => {
    if (
      localRenderer &&
      rows &&
      displayedRun &&
      activeRun.current === displayedRun &&
      isReviewSceneCurrent(displayedRun.scene)
    ) {
      const focusedRows =
        camFocus?.rows ??
        selectedFeatures ??
        selectedGroup?.rows ??
        (selectedRow ? [selectedRow] : [])
      localRenderer.setFaceColors(
        tab === 'features'
          ? featureFaceColors(rows, focusedRows, camFocus?.faceIds)
          : dfmFaceColors(rows, focusedRows, showAllColors)
      )
    }
  }, [
    camFocus,
    displayedRun,
    localRenderer,
    rows,
    selectedGroup,
    selectedFeatures,
    selectedRow,
    showAllColors,
    tab,
  ])

  useEffect(() => {
    if (
      !displayedRun ||
      activeRun.current !== displayedRun ||
      !isReviewSceneCurrent(displayedRun.scene)
    )
      return
    const precedingFilter = kclManager.selectionFilter.peek()
    const faceFilter: typeof precedingFilter = ['face']
    kclManager.setSelectionFilter(faceFilter, wasmInstance)
    const release = () => {
      if (kclManager.selectionFilter.peek() === faceFilter) {
        kclManager.setSelectionFilter(precedingFilter, wasmInstance)
      }
      if (releasePicking.current === release) releasePicking.current = undefined
    }
    releasePicking.current = release
    return release
  }, [displayedRun, kclManager, wasmInstance])

  useEffect(() => {
    if (!displayedRun || !faceIndex) return
    return engine.subscribeTo({
      event: 'query_entity_type_with_point',
      callback: (event) => {
        if (
          activeRun.current !== displayedRun ||
          !isReviewSceneCurrent(displayedRun.scene)
        )
          return
        const ref = event.data.reference
        const face =
          ref?.type === 'face' ? ref.face_id.toLowerCase() : undefined
        const matches = face ? faceIndex.get(face) : undefined
        if (!face || !matches?.length) {
          setFocus(undefined)
          setLocated(undefined)
          return
        }
        const row =
          matches.find(({ id }) => id === selectedRow?.id) ??
          matches.find((candidate) =>
            selectedGroup?.rows.includes(candidate)
          ) ??
          matches[0]
        if (tab === 'dfm') setShowAllColors(false)
        setFocus({ row })
        revealRow(row)
        setLocated({ id: row.id, face })
      },
    })
  }, [
    displayedRun,
    engine,
    faceIndex,
    revealRow,
    selectedGroup,
    selectedRow,
    tab,
  ])

  useLayoutEffect(() => {
    if (located || camFocus || selectedFeatures) {
      rowToReveal.current?.scrollIntoView?.({ block: 'nearest' })
    }
  }, [camFocus, located, selectedFeatures])

  useLayoutEffect(() => {
    if (open && restoreLauncherFocus.current) {
      close.current?.focus()
    } else if (!open && restoreLauncherFocus.current) {
      restoreLauncherFocus.current = false
      launcher.current?.focus()
    }
  }, [open])

  function focusReport(
    nextFocus: Extract<ReportFocus, { row: ReportRow } | { group: ReportGroup }>
  ) {
    if (
      !displayedRun ||
      activeRun.current !== displayedRun ||
      !isReviewSceneCurrent(displayedRun.scene)
    )
      return
    if (tab === 'dfm') setShowAllColors(false)
    setFocus(nextFocus)
    const focusedRows =
      'group' in nextFocus ? nextFocus.group.rows : [nextFocus.row]
    const faceIds =
      tab === 'dfm'
        ? dfmFocusFaces(focusedRows)
        : [...new Set(focusedRows.flatMap((row) => row.faceIds))]
    sendFaceSelection(faceIds)
  }

  function switchTab(next: ReportTab) {
    if (next === tab) return
    setTab(next)
    clearFocus()
  }

  function onTabKey(event: KeyboardEvent<HTMLButtonElement>) {
    let next: ReportTab
    switch (event.key) {
      case 'Home':
        next = 'features'
        break
      case 'End':
        next = 'dfm'
        break
      case 'ArrowLeft':
      case 'ArrowRight':
        next = tab === 'features' ? 'dfm' : 'features'
        break
      default:
        return
    }
    event.preventDefault()
    switchTab(next)
    document.getElementById(`${id}-tab-${next}`)?.focus()
  }

  function renderRow(row: ReportRow, groupLabel: string) {
    const selected =
      row.id === selectedRow?.id ||
      !!camFocus?.rows.includes(row) ||
      !!selectedFeatures?.includes(row)
    return (
      <li key={row.id} className="border-t b-4">
        <button
          type="button"
          ref={
            row.id ===
            (located?.id ?? camFocus?.rows[0]?.id ?? selectedFeatures?.[0]?.id)
              ? rowToReveal
              : undefined
          }
          className={`block ${rowStyle}`}
          aria-pressed={selected}
          disabled={tab === 'features' && !row.faceIds.length}
          onClick={() => {
            if (selected) {
              clearFocus()
              return
            }
            setLocated(undefined)
            focusReport({ row })
          }}
        >
          <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <Swatch color={row.color} />
            <strong className="text-sm">
              {tab === 'dfm' ? dfmLabels.get(row) : row.title}
            </strong>
            {tab === 'dfm' && <span className="text-2">{row.category}</span>}
          </span>
          {tab === 'features' && row.detail && (
            <span className="mt-0.5 block text-2">{row.detail}</span>
          )}
          {tab === 'dfm' && row.detail && row.title !== groupLabel && (
            <span className="mt-0.5 block text-2">{row.title}</span>
          )}
          {selected && row.dfm?.approach && row.detail && (
            <span className="mt-0.5 block text-2">{row.detail}</span>
          )}
          {(tab === 'features' || selected) && row.measurements.length > 0 && (
            <span className="mt-1 block text-2">
              {row.measurements.join(' · ')}
            </span>
          )}
        </button>
      </li>
    )
  }

  function renderGroup(
    group: ReportGroup,
    groupId: string,
    expanded: boolean,
    toggleDisclosure: () => void
  ) {
    const { id: groupKey, label, rows: members } = group
    const showCam =
      tab === 'features' &&
      groupKey === selectedGroup?.id &&
      !!window.electron?.runFeatureCam
    const camCount = showCam ? members.filter((row) => row.cam).length : 0
    return (
      <li key={groupKey} className="border-t b-4">
        <div className="flex items-stretch gap-1">
          <button
            type="button"
            className="flex shrink-0 items-center rounded px-2 hover:bg-2"
            aria-label={`${expanded ? 'Collapse' : 'Expand'} ${label}`}
            aria-expanded={expanded}
            aria-controls={groupId}
            onClick={toggleDisclosure}
          >
            <CustomIcon
              name="caretDown"
              className={`size-4 ${expanded ? '' : '-rotate-90'}`}
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            className={`${rowStyle} flex items-center gap-1.5`}
            aria-pressed={groupKey === selectedGroup?.id}
            disabled={
              tab === 'features' && !members.some((row) => row.faceIds.length)
            }
            onClick={() => {
              if (groupKey === selectedGroup?.id) {
                clearFocus()
                return
              }
              setLocated(undefined)
              focusReport({ group })
            }}
          >
            <Swatch color={members[0].color} />
            <strong className="text-sm">{label}</strong>
            <span className="text-2">{members.length}</span>
          </button>
        </div>
        {showCam && (
          <div className="ml-3 flex flex-wrap items-center gap-2 px-1.5 py-1">
            <button
              type="button"
              className={buttonStyle}
              disabled={!ready || !camCount || isCamExportRunning.value}
              onClick={() => {
                generateFeatureCam(group).catch(reportRejection)
              }}
            >
              Generate CAM
            </button>
            {members.some((row) => row.cam?.kind === 'pocket') && (
              <span className="text-xs text-2">
                Roughing and finishing by setup
              </span>
            )}
            {members.some(
              (row) =>
                row.cam?.kind === 'blind-hole' ||
                row.cam?.kind === 'through-hole'
            ) && (
              <span className="text-xs text-2">
                One drilling operation per setup and drill size
              </span>
            )}
            {camCount < members.length && (
              <span className="text-xs text-2">
                {camCount
                  ? `${camCount} of ${members.length} features supported`
                  : 'No CAM operation available for this group.'}
              </span>
            )}
          </div>
        )}
        <ul id={groupId} hidden={!expanded} className="ml-3">
          {members.map((row) => renderRow(row, label))}
        </ul>
      </li>
    )
  }

  function renderFeatureGroup(
    [category, members]: [string, ReportRow[]],
    index: number
  ) {
    const expanded = disclosure?.includes(category) ?? category === defaultGroup
    return renderGroup(
      {
        id: category,
        label: dfmFeatureGroupLabel(category),
        rows: members,
      },
      `${id}-feature-group-${index}`,
      expanded,
      () =>
        setDisclosure(
          expanded
            ? (disclosure ?? []).filter((group) => group !== category)
            : [category]
        )
    )
  }

  function renderDfmSection({
    id: bucket,
    label,
    groups,
  }: (typeof sections)[number]) {
    const expanded = sectionDisclosure[bucket] ?? bucket === 'review'
    const sectionId = `${id}-dfm-section-${bucket}`
    const count = groups.reduce((total, group) => total + group.rows.length, 0)
    return (
      <li key={bucket} className="border-t b-4">
        <button
          type="button"
          className={`${rowStyle} flex items-center gap-1.5`}
          aria-expanded={expanded}
          aria-controls={sectionId}
          onClick={() =>
            setSectionDisclosure((open) => ({ ...open, [bucket]: !expanded }))
          }
        >
          <CustomIcon
            name="caretDown"
            className={`size-4 shrink-0 ${expanded ? '' : '-rotate-90'}`}
            aria-hidden="true"
          />
          <strong className="text-sm">{label}</strong>
          <span className="text-2">{count}</span>
        </button>
        <ul id={sectionId} hidden={!expanded} className="ml-3">
          {groups.map((group, index) => {
            const groupExpanded =
              ruleDisclosure[group.id] ?? (bucket === 'review' && index === 0)
            return renderGroup(
              group,
              `${sectionId}-rule-${index}`,
              groupExpanded,
              () =>
                setRuleDisclosure((open) => ({
                  ...open,
                  [group.id]: !groupExpanded,
                }))
            )
          })}
        </ul>
      </li>
    )
  }

  const alternatives = located ? faceIndex?.get(located.face) : undefined
  return (
    <>
      <button
        type="button"
        ref={launcher}
        className={buttonStyle}
        hidden={open}
        aria-expanded={open}
        aria-controls={`${id}-panel`}
        onClick={() => {
          restoreLauncherFocus.current = true
          setOpen(true)
          setTab('features')
          setShowAllColors(false)
          runReports().catch(reportRejection)
        }}
      >
        DfM Review
      </button>
      {open && (
        <section
          id={`${id}-panel`}
          aria-labelledby={`${id}-heading`}
          className="flex max-h-[min(72vh,42rem)] w-80 max-w-[48vw] flex-col rounded-md border b-4 bg-1 text-1 shadow-lg"
        >
          <header className="flex items-center justify-between gap-2 border-b b-4 px-3 py-2">
            <h2 id={`${id}-heading`} className="m-0 text-sm font-semibold">
              DfM Review
            </h2>
            <button
              type="button"
              ref={close}
              className={buttonStyle}
              aria-label="Close DfM Review"
              onClick={() => {
                featureRequest?.finish({
                  status: 'unavailable',
                  message: 'DfM Review closed before the selection completed.',
                })
                dismissedCamProgram.current = camSelection?.program
                setFocus(undefined)
                clearRun()
                setStatus({ message: '' })
                setBody(undefined)
                setBodies([])
                setOpen(false)
              }}
            >
              Close
            </button>
          </header>
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
            {bodies.length > 0 && (
              <label className="flex items-center gap-1.5 text-xs">
                Body
                <select
                  value={body ?? ''}
                  disabled={!ready}
                  className="rounded border b-4 bg-2 px-1 py-1 text-1"
                  onChange={(event) => {
                    runReports(event.currentTarget.value).catch(reportRejection)
                  }}
                >
                  <option value="" disabled>
                    Select a body
                  </option>
                  {bodies.map((bodyId, index) => (
                    <option key={bodyId} value={bodyId}>
                      Body {index + 1}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                className={buttonStyle}
                disabled={!ready || 'loading' in status}
                onClick={() => {
                  runReports(body, true).catch(reportRejection)
                }}
              >
                {reports ? 'Refresh reports' : 'Run reports'}
              </button>
              <button
                type="button"
                className={`${buttonStyle} inline-flex items-center gap-1.5`}
                disabled={!ready || !reports || !prepareZookeeperDraft}
                title="Prepare a draft in Zookeeper"
                onClick={draftZookeeperReview}
              >
                <CustomIcon
                  name="sparkles"
                  aria-hidden="true"
                  className="size-4"
                />
                Send to Zookeeper
              </button>
            </div>
          </div>
          <div
            role="tablist"
            aria-label="DfM reports"
            className="flex border-b b-4 px-3"
          >
            {tabs.map(({ id: name, label }) => (
              <button
                type="button"
                key={name}
                role="tab"
                id={`${id}-tab-${name}`}
                aria-selected={tab === name}
                aria-controls={`${id}-report`}
                tabIndex={tab === name ? 0 : -1}
                className={`px-3 py-2 text-sm ${tab === name ? 'bg-3 font-semibold' : 'hover:bg-2'}`}
                onClick={() => switchTab(name)}
                onKeyDown={onTabKey}
              >
                {label}
              </button>
            ))}
          </div>
          <div
            role="tabpanel"
            id={`${id}-report`}
            aria-labelledby={`${id}-tab-${tab}`}
            className="flex min-h-0 flex-col"
          >
            {'loading' in status && !blockedReason && (
              <p role="status" className="px-3 py-2 text-sm">
                Running reports…
              </p>
            )}
            {statusMessage && (
              <p role="status" className="px-3 py-2 text-sm">
                {statusMessage}
              </p>
            )}
            {reports && rows && (
              <>
                <div className="px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <p role="status" className="text-sm">
                      {reports.summary[tab]}
                    </p>
                    <button
                      type="button"
                      className={`${buttonStyle} shrink-0 aria-disabled:opacity-50`}
                      aria-disabled={!focus}
                      onClick={() => {
                        if (focus) clearFocus()
                      }}
                    >
                      {tab === 'features' ? 'Show all' : 'Clear focus'}
                    </button>
                  </div>
                  <p className="text-xs text-2">
                    Part coverage: {reports.partCoverage}
                  </p>
                  {camFocus && (
                    <p role="status" className="text-xs text-2">
                      {camFocus.cam.program.name} ·{' '}
                      {camFocus.rows.map(({ id }) => id).join(', ')}
                    </p>
                  )}
                  {tab === 'dfm' && (
                    <div
                      role="group"
                      aria-label="DfM colors"
                      className="mt-2 flex flex-wrap gap-1"
                    >
                      <button
                        type="button"
                        className={`${buttonStyle} aria-pressed:bg-3`}
                        aria-pressed={!showAllColors}
                        onClick={() => setShowAllColors(false)}
                      >
                        Focused review
                      </button>
                      <button
                        type="button"
                        className={`${buttonStyle} aria-pressed:bg-3`}
                        aria-pressed={showAllColors}
                        onClick={() => setShowAllColors(true)}
                      >
                        All colors
                      </button>
                    </div>
                  )}
                  <ul
                    aria-label="Report legend"
                    className="mt-2 flex flex-wrap gap-x-3 gap-y-1"
                  >
                    {reportLegends[tab].map(({ label, color }) => (
                      <li
                        key={label}
                        className="flex items-center gap-1 text-xs"
                      >
                        <Swatch color={color} />
                        {label}
                      </li>
                    ))}
                  </ul>
                </div>
                {alternatives && alternatives.length > 1 && (
                  <label className="grid gap-1 border-y b-4 px-3 py-2 text-xs">
                    Reports for this face
                    <select
                      value={selectedRow?.id ?? ''}
                      className="w-full rounded border b-4 bg-2 p-1 text-1"
                      onChange={(event) => {
                        const row = alternatives.find(
                          ({ id }) => id === event.target.value
                        )
                        if (!row || !located) return
                        focusReport({ row })
                        revealRow(row)
                        setLocated({ id: row.id, face: located.face })
                      }}
                    >
                      {alternatives.map((row) => (
                        <option key={row.id} value={row.id}>
                          {row.title} — {row.category}
                          {tab === 'dfm' && ` · ${dfmLabels.get(row)}`}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <ul
                  aria-label={
                    tab === 'features' ? 'Recognized features' : 'DfM findings'
                  }
                  className="min-h-0 overflow-y-auto px-1.5 pb-2"
                >
                  {tab === 'features'
                    ? [...featureGroups].map(renderFeatureGroup)
                    : sections.map(renderDfmSection)}
                </ul>
              </>
            )}
          </div>
        </section>
      )}
    </>
  )
}

function Swatch({ color }: { color: string }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block size-2.5 shrink-0 rounded-sm"
      style={{ backgroundColor: color }}
    />
  )
}
