import { useSignals } from '@preact/signals-react/runtime'
import { useCallback, useEffect, useRef, useState } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import type { RunHistory } from '@src/lib/analysis/runs'
import type { Services } from '@src/lib/analysis/AnalysisArea'
import { findReports, type ProjectReport } from '@src/lib/analysis/reports'
import { reportSummary } from '@src/lib/analysis/summary'
import fsZds from '@src/lib/fs-zds'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { getProjectContents } from '@src/lib/projectSession/next/utils'
import styles from './Analysis.module.css'

type Props = Services & {
  history: RunHistory
  opening: OpenProjectSession
  reports: ProjectReport[]
  selected?: string
  select: (id: string) => void
}

type RunSelection = {
  active: boolean
  onClick: () => void
}

function RunButton({
  label,
  title,
  part,
  peakStress,
  active,
  onClick,
}: RunSelection & {
  label: string
  title: string
  part?: string
  peakStress?: string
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
        <span className="shrink-0 text-xs tabular-nums text-2">{label}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate">{title}</span>
          {part && <span className={styles.part}>{part}</span>}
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
  history,
  selected,
  select,
  projects,
  operations,
  cloud,
}: Props) {
  useSignals()
  const { busy, error } = history.refresh.value
  const refresh = useCallback(
    async (manual = false) => {
      if (!projects || !operations || history.refresh.peek().busy) {
        return
      }
      const { lifetime } = history
      const current = () =>
        !lifetime.aborted && projects.currentSession.peek() === opening
      if (!current()) {
        return
      }
      history.refresh.value = { busy: true }
      let reload = manual
      let failure: string | undefined
      try {
        const { storage, contents } = opening.project.peek()
        if (storage && cloud) {
          const update = await cloud.checkForUpdates(storage.projectId, current)
          reload ||= update.refreshed
        }
        if (!current()) return
        const path = fsZds.join(contents.path, 'analysis')
        if (!(await operations.exists(path)) || !current()) return
        const directory = await getProjectContents(operations, path, lifetime)
        if (!current()) return
        const known = new Set(projects.listFiles().map((entry) => entry.path))
        for (const item of findReports([directory])) {
          for (const file of [item.report, ...item.plots, ...item.assets]) {
            if (known.has(file.path) || file.metadata?.type === 'symlink')
              continue
            const issue = projects.applyFileMutation(opening, {
              type: 'created',
              path: file.path,
            })
            if (issue) {
              failure = issue.message
              return
            }
          }
        }
      } catch {
        if (current()) {
          failure = 'Could not refresh analysis runs. Try again.'
        }
      } finally {
        if (!lifetime.aborted) {
          history.refresh.value = { busy: false, error: failure }
          if (reload && current() && !failure) {
            // Existing filenames can have new contents without a tree mutation.
            history.revision.value++
          }
        }
      }
    },
    [opening, projects, operations, cloud, history]
  )
  useEffect(() => {
    void refresh()
  }, [refresh])

  return (
    <section className={styles.runs} aria-label="Analysis runs">
      <div className="flex shrink-0 flex-wrap items-center gap-1 px-2 py-1">
        <h3 className="m-0 mr-auto px-1 text-xs font-semibold">
          Runs{' '}
          <span className="ml-1 font-normal tabular-nums text-2">
            {reports.length}
          </span>
        </h3>
        <button
          type="button"
          className="m-0 rounded border-0 bg-transparent p-1 text-2 hover:bg-3 disabled:opacity-50"
          disabled={busy || !operations || !projects}
          aria-label="Refresh analysis runs"
          title="Refresh analysis runs"
          onClick={() => void refresh(true)}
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
