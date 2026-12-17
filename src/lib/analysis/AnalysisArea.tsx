import { useSignals } from '@preact/signals-react/runtime'
import { useSelector } from '@xstate/react'
import { useContext, useId, useMemo, useState } from 'react'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { CustomIcon } from '@src/components/CustomIcon'
import { Report, type ReportView } from '@src/lib/analysis/Report'
import { projectReports } from '@src/lib/analysis/reports'
import { RunPicker, type RunRequest } from '@src/lib/analysis/RunPicker'
import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { analysisRequest } from '@src/lib/analysis/request'
import type { EditorsService } from '@src/lib/editors/registry/contract'
import { getRelativePathIfContained, toWebSafePath } from '@src/lib/paths'
import type { ProjectSessionService } from '@src/lib/projectSession/next/contract'
import type { ProjectAreaProps } from '@src/lib/workspaces/registry/contract'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import styles from './Analysis.module.css'

export type Services = {
  cloud?: Pick<CloudStorageService, 'checkForUpdates'>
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
    () =>
      services.operations
        ? projectReports(
            opening,
            services.operations,
            project.contents.children
          )
        : [],
    [opening, services.operations, project.contents.children]
  )
  const [selected, select] = useState<string>()
  const [view, setView] = useState<ReportView>('3D')
  const [history, setHistory] = useState<{ requests: RunRequest[] }>()
  const hintId = useId()
  const [question, setQuestion] = useState('')
  const [error, setError] = useState('')
  const requests = history?.requests ?? []
  const pending = requests.filter(
    (request) => !reports.some((item) => item.run === request.run)
  )
  const waiting = pending.find((request) => request.run === selected)
  const report =
    waiting || selected === ''
      ? undefined
      : (reports.find(
          (item) => item.id === selected || (selected && item.run === selected)
        ) ?? reports[0])
  const current = requests.find(
    (request) => request.run === selected && request.run === report?.run
  )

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
      setHistory({
        requests: [
          {
            run: request.run,
            brief: request.attachments[0].name,
            question: question.trim() || model,
          },
          ...requests,
        ],
      })
      select(request.run)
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
            onClick={() => select('')}
          >
            <CustomIcon name="plus" className="h-4 w-4" aria-hidden />
          </button>
        )}
      </AreaMenu>
      <div className={styles.content}>
        {report ? (
          <Report
            key={report.report.path}
            opening={opening}
            report={report}
            preferredView={view}
            onViewChange={setView}
            actor={controller?.actor}
            brief={current?.brief}
            {...services}
          />
        ) : (
          <div className={styles.prompt}>
            <Beam />
            {waiting ? (
              <>
                <h2 className="text-base font-semibold">
                  Continue in Zookeeper
                </h2>
                <p className="break-words">{waiting.question}</p>
                <p role="status" className="text-2">
                  Answer any follow-up questions in chat. The report and plots
                  will appear here when Zookeeper saves the results.
                </p>
                <button
                  type="button"
                  className="self-start rounded border b-4 bg-2 px-3 py-1 text-default"
                  onClick={() => select('')}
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
      <RunPicker
        opening={opening}
        reports={reports}
        pending={pending}
        selected={report?.id ?? waiting?.run ?? ''}
        select={select}
        actor={controller?.actor}
        working={!!working}
        {...services}
      />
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
