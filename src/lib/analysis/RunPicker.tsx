import { useSelector } from '@xstate/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import type { RunRequest } from '@src/lib/analysis/runs'
import type { Services } from '@src/lib/analysis/AnalysisArea'
import { findReports, type ProjectReport } from '@src/lib/analysis/reports'
import { reportSummary } from '@src/lib/analysis/summary'
import fsZds from '@src/lib/fs-zds'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { getProjectContents } from '@src/lib/projectSession/next/utils'
import type { ZookeeperManagerActor } from '@src/lib/zookeeper/zookeeperManagerMachine'
import styles from './Analysis.module.css'

type Props = Services & {
  lifetime: AbortSignal
  opening: OpenProjectSession
  reports: ProjectReport[]
  pending: RunRequest[]
  selected: string
  select: (id: string) => void
  actor?: ZookeeperManagerActor
  working: boolean
}

type RunSelection = {
  active: boolean
  onClick: () => void
}

function RequestAge({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now)
  const minutes = Math.max(0, Math.floor((now - since) / 60000))
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [])
  return (
    <time
      className="block text-xs tabular-nums text-2"
      dateTime={new Date(since).toISOString()}
    >
      {minutes === 0
        ? 'Requested just now'
        : 'Requested ' + minutes + ' min ago'}
    </time>
  )
}

function RunButton({
  label,
  title,
  part,
  peakStress,
  requestedAt,
  active,
  onClick,
}: RunSelection & {
  label: string
  title: string
  part?: string
  peakStress?: string
  requestedAt?: number
}) {
  const name = [
    label,
    title,
    part,
    peakStress && 'Peak von Mises stress ' + peakStress,
  ]
    .filter(Boolean)
    .join(' · ')
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (active) button.current?.scrollIntoView?.({ block: 'nearest' })
  }, [active])
  return (
    <li>
      <button
        ref={button}
        type="button"
        className={styles.run}
        aria-pressed={active}
        aria-label={name}
        title={name}
        onClick={onClick}
      >
        {requestedAt === undefined && (
          <span className="shrink-0 text-xs tabular-nums text-2">{label}</span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate">{title}</span>
          {part && <span className={styles.part}>{part}</span>}
          {requestedAt !== undefined && <RequestAge since={requestedAt} />}
        </span>
        {peakStress && (
          <span
            className="shrink-0 text-xs tabular-nums"
            title="Peak von Mises stress"
          >
            {peakStress}
          </span>
        )}
      </button>
    </li>
  )
}

function SavedRun({
  report,
  number,
  ...selection
}: RunSelection & { report: ProjectReport; number: number }) {
  const [summary, setSummary] = useState<ReturnType<typeof reportSummary>>()
  useEffect(() => {
    let cancelled = false
    void report
      .read()
      .then((text) => {
        if (cancelled) return
        setSummary(reportSummary(text))
      })
      .catch(() => {
        if (!cancelled) setSummary(undefined)
      })
    return () => {
      cancelled = true
    }
  }, [report])
  return (
    <RunButton
      {...selection}
      label={'Run ' + number}
      title={summary?.subtitle || summary?.title || report.job.slice(0, 8)}
      part={summary?.subtitle ? summary.title : undefined}
      peakStress={summary?.peakStress}
    />
  )
}

export function RunPicker({
  opening,
  reports,
  pending,
  lifetime,
  selected,
  select,
  actor,
  working,
  projects,
  operations,
  cloud,
}: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const refreshing = useRef(false)
  // A turn may have finished while the pane was closed.
  const wasWorking = useRef(working || pending.length > 0)
  // A chat reply can arrive before the open project's file tree catches up.
  // Use the reply only as a signal, never as a path to open.
  const announced = useSelector(
    actor,
    (state) =>
      state?.context.conversation?.exchanges
        .at(-1)
        ?.deltasAggregated.match(/analysis\/[\w/-]+\/report\.md/)?.[0]
  )
  const missing =
    announced &&
    !reports.some((item) => 'analysis/' + item.id + '/report.md' === announced)
      ? announced
      : undefined
  const refresh = useCallback(async () => {
    if (!projects || !operations || refreshing.current) return
    const current = () =>
      !lifetime.aborted && projects.currentSession.peek() === opening
    if (!current()) return
    refreshing.current = true
    setBusy(true)
    setError('')
    try {
      const { storage, contents } = opening.project.peek()
      if (storage && cloud)
        await cloud.checkForUpdates(storage.projectId, current)
      if (!current()) return
      const path = fsZds.join(contents.path, 'analysis')
      if (!(await operations.exists(path)) || !current()) return
      const directory = await getProjectContents(operations, path, lifetime)
      if (!current()) return
      const known = new Set(projects.listFiles().map((entry) => entry.path))
      for (const item of findReports([directory])) {
        for (const file of [item.report, ...item.plots]) {
          if (known.has(file.path) || file.metadata?.type === 'symlink')
            continue
          const issue = projects.applyFileMutation(opening, {
            type: 'created',
            path: file.path,
          })
          if (issue) {
            setError(issue.message)
            return
          }
        }
      }
    } catch {
      if (current()) setError('Could not refresh analysis runs. Try again.')
    } finally {
      refreshing.current = false
      if (!lifetime.aborted) setBusy(false)
    }
  }, [opening, projects, operations, cloud, lifetime])
  const waiting = pending.length > 0
  useEffect(() => {
    const finished = wasWorking.current && !working
    wasWorking.current = working
    if (missing || (finished && waiting)) void refresh()
  }, [missing, working, waiting, refresh])

  if (!reports.length && !waiting && !missing && !error) return null
  return (
    <section className={styles.runs} aria-label="Analysis runs">
      <div className="flex shrink-0 flex-wrap items-center gap-1 px-2 py-1">
        <h3 className="m-0 mr-auto px-1 text-xs font-semibold">
          Runs{' '}
          <span className="ml-1 font-normal tabular-nums text-2">
            {reports.length + pending.length}
          </span>
        </h3>
        <button
          type="button"
          className="m-0 rounded border-0 bg-transparent p-1 text-2 hover:bg-3 disabled:opacity-50"
          disabled={busy}
          aria-label="Refresh analysis runs"
          title="Refresh analysis runs"
          onClick={() => void refresh()}
        >
          <CustomIcon name="refresh" className="h-4 w-4" aria-hidden />
        </button>
        <button
          type="button"
          className="m-0 flex items-center gap-1 rounded border-0 bg-ml-green px-2 py-1 text-xs font-medium text-black hover:bg-ml-green/90 disabled:opacity-50"
          disabled={selected === ''}
          onClick={() => select('')}
        >
          <CustomIcon name="plus" className="h-3.5 w-3.5" aria-hidden />
          New run
        </button>
      </div>
      <div className="min-h-0 overflow-y-auto overscroll-contain px-2 pb-2">
        {error && (
          <p role="alert" className="px-1 pb-1 text-xs">
            {error}
          </p>
        )}
        <ul className="m-0 grid grid-cols-1 list-none gap-1 p-0">
          {pending.map((request) => (
            <RunButton
              key={request.run}
              label="Requested"
              requestedAt={request.requestedAt}
              title={request.question}
              active={selected === request.run}
              onClick={() => select(request.run)}
            />
          ))}
          {reports.map((item, index) => (
            <SavedRun
              key={item.id}
              report={item}
              number={reports.length - index}
              active={selected === item.id}
              onClick={() => select(item.id)}
            />
          ))}
        </ul>
      </div>
    </section>
  )
}
