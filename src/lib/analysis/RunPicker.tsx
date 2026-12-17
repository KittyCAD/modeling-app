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

function RunOption({
  report,
  number,
}: {
  report: ProjectReport
  number: number
}) {
  const [title, setTitle] = useState('')
  useEffect(() => {
    let cancelled = false
    void report
      .read()
      .then((text) => {
        if (cancelled) return
        const heading = text.match(/^#\s+(.+)$/m)?.[1]
        const name = heading && reportContent(heading).textContent?.trim()
        const [part, ...load] = name?.split(': ') ?? []
        setTitle(load.length ? load.join(': ') + ' · ' + part : (part ?? ''))
      })
      .catch(() => {
        if (!cancelled) setTitle('')
      })
    return () => {
      cancelled = true
    }
  }, [report])
  return (
    <option value={report.id} title={report.report.path}>
      Run {number} · {title || report.job.slice(0, 8)}
    </option>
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
    <>
      <div className="flex shrink-0 items-center gap-2 border-b b-4 p-2">
        <select
          aria-label="Analysis report"
          className="min-w-0 flex-1 truncate rounded border b-4 bg-2 p-1 text-default"
          value={selected}
          onChange={(event) => select(event.target.value)}
        >
          <option value="">New analysis</option>
          {pending.map((request) => (
            <option key={request.run} value={request.run}>
              Requested · {request.question}
            </option>
          ))}
          {reports.map((item, index) => (
            <RunOption
              key={item.id}
              report={item}
              number={reports.length - index}
            />
          ))}
        </select>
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
      {error && (
        <p role="alert" className="px-3 pt-2 text-xs">
          {error}
        </p>
      )}
    </>
  )
}
