import { useSignals } from '@preact/signals-react/runtime'
import { useSelector } from '@xstate/react'
import { useContext, useId, useMemo, useRef, useState } from 'react'
import type { MeshSettings } from '@src/lib/analysis/mesh'
import { CustomIcon } from '@src/components/CustomIcon'
import { Report, type ReportView } from '@src/lib/analysis/Report'
import { projectReports } from '@src/lib/analysis/reports'
import { RunPicker } from '@src/lib/analysis/RunPicker'
import type { RunHistory } from '@src/lib/analysis/runs'
import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { analysisRequest } from '@src/lib/analysis/request'
import type { EditorsService } from '@src/lib/editors/registry/contract'
import { getRelativePathIfContained, toWebSafePath } from '@src/lib/paths'
import type { ProjectSessionService } from '@src/lib/projectSession/next/contract'
import type { ProjectAreaProps } from '@src/lib/workspaces/registry/contract'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import { AnalysisStarters, Beam } from '@src/lib/analysis/AnalysisStarters'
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
  history,
  ...services
}: ProjectAreaProps & Services & { history: RunHistory }) {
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
  const [selected, select] = useState<string | undefined>(() => {
    const latest = history.requests.peek()[0]
    return latest && latest.requestedAt >= (reports[0]?.time ?? 0)
      ? latest.run
      : undefined
  })
  const [view, setView] = useState<ReportView>('3D')
  const [mesh, setMesh] = useState<MeshSettings>({ wireframe: false })
  const hintId = useId()
  const input = useRef<HTMLTextAreaElement>(null)
  const [question, setQuestion] = useState('')
  const [error, setError] = useState('')
  const requests = history.requests.value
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
  const current = requests.find((request) => request.run === report?.run)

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
      history.lifetime.aborted ||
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
      history.requests.value = [
        {
          run: request.run,
          requestedAt: request.requestedAt,
          brief: request.attachments[0].name,
          question: question.trim() || model,
        },
        ...history.requests.peek(),
      ]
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
      <div className={styles.content}>
        {report ? (
          <Report
            key={report.report.path}
            opening={opening}
            report={report}
            preferredView={view}
            onViewChange={setView}
            settings={mesh}
            onSettingsChange={setMesh}
            actor={controller?.actor}
            history={history}
            brief={current?.brief}
            {...services}
          />
        ) : (
          <div className={styles.prompt}>
            {waiting ? (
              <>
                <Beam />
                <h2 className="text-base font-semibold">
                  Continue in Zookeeper
                </h2>
                <p className="break-words">{waiting.question}</p>
                <p role="status" className="text-2">
                  Answer any follow-up questions in chat. The report and plots
                  will appear here when Zookeeper saves the results.
                </p>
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
                <AnalysisStarters
                  question={question}
                  onChoose={(draft) => {
                    setQuestion(draft)
                    input.current?.focus()
                  }}
                />
                <textarea
                  ref={input}
                  rows={3}
                  className="w-full grow resize-none rounded-md border b-4 bg-2 p-3 text-default placeholder:text-2"
                  aria-label="Analysis question"
                  aria-describedby={hintId}
                  placeholder="Pick a question or write your own…"
                  value={question}
                  onChange={(event) => setQuestion(event.target.value)}
                />
                <p id={hintId} className={styles.hint}>
                  Zookeeper can ask for missing details in chat and save the
                  report and plots here.
                </p>
                <button
                  type="button"
                  disabled={!!reason}
                  onClick={ask}
                  className="m-0 flex items-center justify-center gap-2 rounded-md border-0 !bg-chat px-3 py-2 font-medium !text-on-chat enabled:hover:brightness-95 disabled:opacity-50"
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
        lifetime={history.lifetime}
        selected={report?.id ?? waiting?.run ?? ''}
        select={select}
        actor={controller?.actor}
        working={!!working}
        {...services}
      />
    </div>
  )
}
