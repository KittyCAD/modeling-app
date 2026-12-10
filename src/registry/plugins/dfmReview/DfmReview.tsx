import { effect } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import type { KclManager } from '@src/lang/KclManager'
import { EngineConnectionManagerEvents } from '@src/lib/engineConnection/utils'
import { reportRejection, trap } from '@src/lib/trap'
import { uuidv4 } from '@src/lib/utils'
import type { Selections } from '@src/machines/modelingSharedTypes'
import type { EngineSceneViewExtensionProps } from '@src/registry/contracts/engineScene'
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
const featureGroupLabels: Record<string, string> = {
  Pocket: 'Pockets and recesses',
  Boss: 'Bosses',
  'Blind hole': 'Blind holes',
  'Through hole': 'Through holes',
  Opening: 'Openings',
  Wall: 'Walls',
  'Unclassified region': 'Unclassified regions',
}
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
  reports: ReviewReports
}
// The modeling overlay can unmount the pane while the editor stays open.
const cachedReviews = new WeakMap<KclManager, CachedReview>()

type ReportGroup = { id: string; label: string; rows: ReportRow[] }

type ReportFocus = { row: ReportRow } | { group: ReportGroup }

type Status =
  | { loading: true }
  | { message: string }
  | { reports: ReviewReports; run: ReviewRun }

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
  const [disclosure, setDisclosure] = useState<string | null>()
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
      if (cached && changed(cached.scene)) cachedReviews.delete(kclManager)
      const run = activeRun.current
      if (run && changed(run.scene))
        invalidate('Model changed. Run reports again.')
    })
    const offline = () => {
      cachedReviews.delete(kclManager)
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

  async function runReports(requestedBody?: string, refresh = false) {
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
    if (!ipc || !scene) {
      setStatus({
        message: 'Wait for a valid model and an active engine connection.',
      })
      return
    }

    const run: ReviewRun = { requestId: uuidv4(), scene, runningWorker: false }
    activeRun.current = run
    const ownsRun = () =>
      activeRun.current === run && isReviewSceneCurrent(run.scene)
    const showError = (message: string) => {
      activeRun.current = undefined
      setStatus({ message })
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
        setStatus({ reports: cached.reports, run })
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
      const response = await ipc.invoke<DfmRunResult>(DFM_RUN_CHANNEL, request)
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
      cachedReviews.set(kclManager, { scene, bodyIds, bodyId: target, reports })
      setStatus({ reports, run })
    } catch (failure) {
      if (ownsRun()) {
        showError(
          failure instanceof Error
            ? failure.message
            : 'Could not run DfM reports.'
        )
      }
    }
  }

  const reports = 'reports' in status ? status.reports : undefined
  const displayedRun = 'reports' in status ? status.run : undefined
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

    const prompt = [
      `Read the attached DfM report (${file.name}) and review it without changing the model.`,
      'Use the attached report as the source for findings about the analyzed snapshot.',
      'List the actionable findings from highest to lowest severity and group related findings by rule or feature.',
      'Explain each group using the reported evidence and ask specific design-intent questions where the answers would affect which changes make sense.',
      'Group unevaluated checks separately and explain which inputs are missing. Keep passed checks out of the action list.',
      'End with this exact question on its own line.',
      '',
      'Which of these would you like to address?',
    ].join('\n')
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

  const revealRow = useCallback(
    (row: ReportRow) => {
      if (tab === 'features') {
        setDisclosure(row.category)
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
        selectedGroup?.rows ?? (selectedRow ? [selectedRow] : [])
      localRenderer.setFaceColors(
        tab === 'features'
          ? featureFaceColors(rows, focusedRows)
          : dfmFaceColors(rows, focusedRows, showAllColors)
      )
    }
  }, [
    displayedRun,
    localRenderer,
    rows,
    selectedGroup,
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
    if (located) rowToReveal.current?.scrollIntoView?.({ block: 'nearest' })
  }, [located])

  useLayoutEffect(() => {
    if (open) {
      restoreLauncherFocus.current = true
      close.current?.focus()
    } else if (restoreLauncherFocus.current) {
      restoreLauncherFocus.current = false
      launcher.current?.focus()
    }
  }, [open])

  function focusReport(nextFocus: ReportFocus) {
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
    const selected = row.id === selectedRow?.id
    return (
      <li key={row.id} className="border-t b-4">
        <button
          type="button"
          ref={row.id === located?.id ? rowToReveal : undefined}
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
    const expanded =
      category === (disclosure === undefined ? defaultGroup : disclosure)
    return renderGroup(
      {
        id: category,
        label: featureGroupLabels[category] ?? category,
        rows: members,
      },
      `${id}-feature-group-${index}`,
      expanded,
      () => setDisclosure(expanded ? null : category)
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
