import { useSignals } from '@preact/signals-react/runtime'
import type { Services } from '@src/lib/analysis/AnalysisArea'
import { revealAnalysis } from '@src/lib/analysis/AnalysisShortcut'
import {
  findReports,
  type ProjectReport,
  projectReports,
  savedRunId,
} from '@src/lib/analysis/reports'
import type { RunHistory } from '@src/lib/analysis/runs'
import { isRecord } from '@src/lib/utils'
import type { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import { parseZookeeperActivity } from '@src/lib/zookeeper/activityMessages'
import type { ProjectResultActionProps } from '@src/lib/zookeeper/registry/contract'
import { useEffect, useRef, useState } from 'react'

type Props = ProjectResultActionProps &
  Pick<Services, 'operations' | 'projects'> & {
    history: RunHistory
    tabs?: Pick<
      ReturnType<typeof createWorkspaceTabs>,
      'library' | 'items' | 'activeId'
    >
  }

export function analysisLinks({
  responses,
  deltasAggregated,
}: ProjectResultActionProps['exchange']) {
  const ids = new Set<string>()
  let structured = false
  const unconfirmed = new Set<string>()
  for (const response of responses) {
    if (
      !('activity' in response) ||
      !isRecord(response.activity) ||
      response.activity.kind !== 'tool' ||
      response.activity.name !== 'save_analysis'
    ) {
      continue
    }
    const action = parseZookeeperActivity(response)
    const callId = action?.kind === 'tool' ? action.call_id.trim() : ''
    const saved =
      action?.kind === 'tool' &&
      callId !== '' &&
      action.status === 'completed' &&
      action.ok === true
    // A legacy answer cannot disambiguate a successful save from a failed sibling.
    if (saved) {
      unconfirmed.delete(callId)
    } else {
      unconfirmed.add(callId)
    }
    if (!('analysis_report_path' in response.activity)) {
      continue
    }
    structured = true
    const path = response.activity.analysis_report_path
    if (saved && typeof path === 'string') {
      const id = savedRunId(path)
      if (id) {
        ids.add(id)
      }
    }
  }
  if (
    structured ||
    unconfirmed.size > 0 ||
    responses.some((item) => 'error' in item)
  ) {
    return { ids, structured }
  }
  // Old conversations only recorded the project-relative path in the final answer.
  const final = responses.findLast((item) => 'end_of_stream' in item)
  if (final) {
    const text = final.end_of_stream.whole_response || deltasAggregated
    const references =
      /(?:^|[\s[\x60("'<>*])(analysis\/run-[\da-f-]+\/[\da-f-]+\/report\.md)(?=$|[\s\]\x60)"'<>*]|[.,;:!](?:\s|$))/gi
    for (const match of text.matchAll(references)) {
      const id = savedRunId(match[1])
      if (id) {
        ids.add(id)
      }
    }
  }
  return { ids, structured }
}

export default function AnalysisResultAction(props: Props) {
  useSignals()
  const { opening, operations, exchange } = props
  const { ids, structured } = analysisLinks(exchange)
  if (!ids.size) {
    return null
  }
  const reports = operations
    ? projectReports(
        opening,
        operations,
        opening.project.value.contents.children
      )
    : []
  return Array.from(ids, (id) => {
    const index = reports.findIndex((item) => item.id === id)
    const report = reports[index]
    if (!report && !structured) {
      return null
    }
    return (
      <OpenResult
        key={id}
        {...props}
        id={id}
        report={report}
        number={ids.size > 1 && report ? reports.length - index : undefined}
      />
    )
  })
}

function OpenResult({
  opening,
  history,
  projects,
  tabs,
  onOpen,
  id,
  report,
  number,
}: Props & { id: string; report?: ProjectReport; number?: number }) {
  useSignals()
  const [checking, setChecking] = useState(false)
  const [failed, setFailed] = useState(false)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const tab = tabs?.items.value.find((item) => item.id === tabs.activeId.value)
  const current = tabs?.library.active.value
  const available = () =>
    !!tab &&
    tab.scope !== 'global' &&
    tab.opening === opening &&
    tabs?.activeId.value === tab.id &&
    tabs.items.value.includes(tab) &&
    current === tabs.library.active.value &&
    !!current &&
    !current.arranging.value &&
    projects?.currentSession.value === opening &&
    !history.lifetime.aborted

  async function open() {
    if (!report || !current || checking || !available()) {
      return
    }
    const attempt = ++history.attempt
    setChecking(true)
    setFailed(false)
    try {
      const text = await report.read()
      if (!mounted.current || attempt !== history.attempt || !available()) {
        return
      }
      const files = opening.project.peek().contents.children
      if (
        !text.trim() ||
        !findReports(files).some(
          (item) => item.id === id && item.report.path === report.report.path
        )
      ) {
        setFailed(true)
        return
      }
      const placement = revealAnalysis(current)
      if (placement) {
        history.requested.value = { placement, id }
        onOpen?.()
      }
    } catch {
      if (mounted.current && attempt === history.attempt && available()) {
        setFailed(true)
      }
    } finally {
      if (mounted.current) {
        setChecking(false)
      }
    }
  }

  return (
    <div className="px-3 pb-2">
      <button
        type="button"
        onClick={() => void open()}
        className="m-0 rounded border b-4 bg-default px-2 py-1 text-xs font-medium text-default hover:bg-3 disabled:opacity-50"
        title={
          report
            ? 'analysis/' + id + '/report.md'
            : 'This report is unavailable in this project.'
        }
        disabled={checking || !report || !available()}
        aria-busy={checking}
      >
        Open in Analysis{number ? ' · Run ' + number : ''}
      </button>
      {failed && (
        <p role="alert" className="mt-1 text-xs">
          Could not read the saved report. Refresh the project and try again.
        </p>
      )}
    </div>
  )
}
