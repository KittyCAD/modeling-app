import { useSelector } from '@xstate/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import type { Services } from '@src/lib/analysis/AnalysisArea'
import { findReports, type ProjectReport } from '@src/lib/analysis/reports'
import { reportContent } from '@src/lib/analysis/summary'
import fsZds from '@src/lib/fs-zds'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { getProjectContents } from '@src/lib/projectSession/next/utils'
import type { ZookeeperManagerActor } from '@src/lib/zookeeper/zookeeperManagerMachine'
import styles from './Analysis.module.css'

export type RunRequest = { run: string; brief: string; question: string }

type Props = Services & {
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

function RunButton({
  label,
  title,
  part,
  active,
  onClick,
}: RunSelection & { label: string; title: string; part?: string }) {
  const name = [label, title, part].filter(Boolean).join(' · ')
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
        <span className="shrink-0 text-xs tabular-nums text-2">{label}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{title}</span>
          {part && <span className={styles.part}>{part}</span>}
        </span>
        {active && (
          <CustomIcon
            name="checkmark"
            className="h-4 w-4 shrink-0 text-primary"
            aria-hidden
          />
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
  const [title, setTitle] = useState('')
  useEffect(() => {
    let cancelled = false
    void report
      .read()
      .then((text) => {
        if (cancelled) return
        const heading = text.match(/^#\s+(.+)$/m)?.[1]
        setTitle(
          heading ? (reportContent(heading).textContent?.trim() ?? '') : ''
        )
      })
      .catch(() => {
        if (!cancelled) setTitle('')
      })
    return () => {
      cancelled = true
    }
  }, [report])
  const [part, ...load] = title.split(': ')
  return (
    <RunButton
      {...selection}
      label={'Run ' + number}
      title={load.join(': ') || part || report.job.slice(0, 8)}
      part={load.length ? part : undefined}
    />
  )
}

export function RunPicker({
  opening,
  reports,
  pending,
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
  const wasWorking = useRef(working)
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
      !opening.signal.aborted && projects.currentSession.peek() === opening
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
      const directory = await getProjectContents(
        operations,
        path,
        opening.signal
      )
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
      if (!opening.signal.aborted) setBusy(false)
    }
  }, [opening, projects, operations, cloud])
  const waiting = pending.length > 0
  useEffect(() => {
    const finished = wasWorking.current && !working
    wasWorking.current = working
    if (missing || (finished && waiting)) void refresh()
  }, [missing, working, waiting, refresh])

  if (!reports.length && !waiting && !missing && !error) return null
  return (
    <section className={styles.runs} aria-label="Analysis runs">
      <div className="flex shrink-0 items-center justify-between px-2 py-1">
        <h3 className="m-0 px-1 text-xs font-semibold">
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
