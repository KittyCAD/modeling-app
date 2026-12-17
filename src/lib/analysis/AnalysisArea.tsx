import { useSignals } from '@preact/signals-react/runtime'
import { useSelector } from '@xstate/react'
import { useContext, useId, useMemo, useState } from 'react'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { CustomIcon } from '@src/components/CustomIcon'
import { Report } from '@src/lib/analysis/Report'
import { findReports } from '@src/lib/analysis/reports'
import { analysisRequest } from '@src/lib/analysis/request'
import type { EditorsService } from '@src/lib/editors/registry/contract'
import { getRelativePathIfContained, toWebSafePath } from '@src/lib/paths'
import type { ProjectSessionService } from '@src/lib/projectSession/next/contract'
import type { ProjectAreaProps } from '@src/lib/workspaces/registry/contract'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import styles from './Analysis.module.css'

export type Services = {
  projects?: ProjectSessionService
  operations?: FileOperationsRegistryService
  editors?: EditorsService
}

export default function AnalysisArea({
  opening,
  active,
  ...services
}: ProjectAreaProps & Services) {
  useSignals()
  const chat = useContext(ProjectZookeeperContext)
  const controller =
    chat?.opening === opening ? chat.controller.value : undefined
  const project = opening.project.value
  const root = project.contents.path
  const reports = useMemo(
    () => findReports(project.contents.children),
    [project.contents.children]
  )
  const [selected, select] = useState<string>()
  const [previous, setPrevious] = useState<{ ids: string[]; brief: string }>()
  const hintId = useId()
  const [question, setQuestion] = useState('')
  const [error, setError] = useState('')
  const result =
    previous && reports.find((item) => !previous.ids.includes(item.id))
  const report =
    result ||
    (selected === '' || previous
      ? undefined
      : (reports.find((item) => item.id === selected) ?? reports[0]))

  const editor = active?.editor
  const entry = editor?.src.value
  const relative = entry && getRelativePathIfContained(root, entry)
  const model =
    relative && /\.(kcl|stp|step)$/i.test(relative)
      ? toWebSafePath(relative)
      : undefined
  const disconnected = useSelector(
    controller?.actor,
    (state) => state?.context.abruptlyClosed || state?.context.setupFailed
  )
  const working =
    controller?.queue.value.length ||
    controller?.isClearingChat.value ||
    controller?.conversationDetails.value.get(
      controller.currentConversationId.value ?? ''
    )?.status === 'working'
  const reason = !project.metadata.readWriteAccess
    ? 'This project is read-only.'
    : !model
      ? 'Open a KCL or STEP model in this project.'
      : !controller ||
          controller.showManualConnect.value ||
          disconnected ||
          chat?.editor.value !== editor
        ? 'Connect Zookeeper to the current model.'
        : working
          ? 'Zookeeper is working on this project.'
          : undefined

  function ask() {
    if (
      reason ||
      !model ||
      !chat ||
      !controller ||
      opening.signal.aborted ||
      chat.controller.peek() !== controller ||
      chat.editor.peek() !== editor ||
      editor?.src.peek() !== entry ||
      !opening.project.peek().metadata.readWriteAccess
    )
      return
    try {
      const request = analysisRequest(model, question)
      const mode = chat.settings.peek().current.peek().app.zookeeperMode
      controller.sendOrQueue(
        request.prompt,
        mode.project ?? mode.user,
        request.attachments
      )
      setPrevious({
        ids: reports.map((item) => item.id),
        brief: request.attachments[0].name,
      })
      setQuestion('')
      setError('')
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Could not start the analysis.'
      )
    }
  }

  return (
    <div className={styles.area}>
      <AreaMenu>
        {report && (
          <button
            type="button"
            aria-label="New analysis"
            title="New analysis"
            className="m-0 rounded border-0 bg-transparent p-1 text-default hover:bg-3"
            onClick={() => {
              select('')
              setPrevious(undefined)
            }}
          >
            <CustomIcon name="plus" className="h-4 w-4" aria-hidden />
          </button>
        )}
      </AreaMenu>
      {reports.length > 0 && (!report || reports.length > 1) && (
        <div className="flex shrink-0 items-center gap-2 border-b b-4 p-2">
          <select
            aria-label="Analysis report"
            className="min-w-0 flex-1 rounded border b-4 bg-2 p-1 text-default"
            value={report?.id ?? ''}
            onChange={(event) => {
              select(event.target.value)
              setPrevious(undefined)
            }}
          >
            <option value="">
              {previous && !result ? 'Requested analysis' : 'New analysis'}
            </option>
            {reports.map((item) => (
              <option key={item.id} value={item.id}>
                Run {item.id.slice(0, 8)}
              </option>
            ))}
          </select>
        </div>
      )}
      {report ? (
        <Report
          key={report.report.path}
          opening={opening}
          report={report}
          actor={controller?.actor}
          brief={result ? previous?.brief : undefined}
          {...services}
        />
      ) : (
        <div className={styles.prompt}>
          <Beam />
          {previous ? (
            <>
              <h2 className="text-base font-semibold">Continue in Zookeeper</h2>
              <p role="status" className="text-2">
                Answer any follow-up questions in chat. The report and plots
                will appear here when Zookeeper saves the results.
              </p>
              <button
                type="button"
                className="self-start rounded border b-4 bg-2 px-3 py-1 text-default"
                onClick={() => setPrevious(undefined)}
              >
                New analysis
              </button>
            </>
          ) : (
            <>
              <div>
                <h2 className="text-base font-semibold">
                  What do you want to test?
                </h2>
                {model && (
                  <p className="truncate text-xs text-2" title={model}>
                    {model}
                  </p>
                )}
              </div>
              <textarea
                rows={3}
                className="w-full grow resize-none rounded-md border b-4 bg-2 p-3 text-default placeholder:text-2"
                aria-label="Analysis question"
                aria-describedby={hintId}
                placeholder="How far will the tip bend under a 100 N load?"
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
              />
              <p id={hintId} className={styles.hint}>
                Zookeeper can ask about loads, supports and materials in chat,
                then save a report and plots in this project.
              </p>
              <button
                type="button"
                disabled={!!reason}
                onClick={ask}
                className="m-0 flex items-center justify-center gap-2 rounded-md border-0 bg-primary px-3 py-2 font-medium text-white hover:brightness-110 disabled:opacity-50"
              >
                <CustomIcon name="sparkles" className="h-4 w-4" aria-hidden />{' '}
                Ask Zookeeper
              </button>
              {reason && <p className="text-xs text-2">{reason}</p>}
              {error && <p role="alert">{error}</p>}
            </>
          )}
        </div>
      )}
    </div>
  )
}

// Schematic only, never presented as a result.
function Beam() {
  const gradient = useId()
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 174 68"
      className="h-16 w-40 self-center"
    >
      <defs>
        <linearGradient id={gradient}>
          <stop stopColor="#406eff" />
          <stop offset=".33" stopColor="#259fc8" />
          <stop offset=".61" stopColor="#36c8a9" />
          <stop offset=".82" stopColor="#e9c451" />
          <stop offset="1" stopColor="#ef7547" />
        </linearGradient>
      </defs>
      <g fill="none" stroke="currentColor" opacity=".45">
        <path d="M15 5v44m-7-36 7-7m-7 15 7-7m-7 15 7-7m-7 15 7-7m-7 15 7-7" />
        <path d="M17 17H155v16H17" strokeDasharray="4 4" />
      </g>
      <path
        d="M16 17Q85 17 155 47v16Q85 33 16 33Z"
        fill={'url(#' + gradient + ')'}
      />
      <g stroke="#101c33" opacity=".44" fill="none">
        <path d="M16 25Q85 25 155 55" />
        {Array.from({ length: 17 }, (_, i) => (
          <path
            key={i}
            d={
              'M' +
              (16 + (139 * i) / 17) +
              ' ' +
              (17 + 30 * (i / 17) ** 2) +
              'v16'
            }
          />
        ))}
      </g>
      <path
        d="M150 5v30m-6-7 6 7 6-7"
        stroke="currentColor"
        strokeWidth="2"
        fill="none"
      />
    </svg>
  )
}
