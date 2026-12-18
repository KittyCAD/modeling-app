import { effect, signal, type Signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { useContext, useEffect, useMemo, useState } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import { PaneEmptyStateButton } from '@src/components/PaneEmptyStateButton'
import { GuideWelcome } from '@src/lib/assemblyInstructions/GuideWelcome'
import { prepareGuideRequest } from '@src/lib/assemblyInstructions/generateGuide'
import {
  guideSample,
  projectGuides,
} from '@src/lib/assemblyInstructions/guidePrompt'
import {
  parseGuideIndex,
  readMarkdownGuide,
  type GuideSources,
} from '@src/lib/assemblyInstructions/markdownGuide'
import type { EditorsService } from '@src/lib/editors/registry/contract'
import fsZds from '@src/lib/fs-zds'
import { PageView } from '@src/lib/javascriptPages/PageView'
import type { PageEngine } from '@src/lib/javascriptPages/engine'
import type { PageResult } from '@src/lib/javascriptPages/execute'
import { getRelativePathIfContained, toWebSafePath } from '@src/lib/paths'
import type {
  OpenProjectSession,
  ProjectSessionService,
  ProjectSourcesService,
} from '@src/lib/projectSession/next/contract'
import { isErr } from '@src/lib/trap'
import type { ProjectAreaProps } from '@src/lib/workspaces/registry/contract'
import type { ConversationStatus } from '@src/lib/zookeeper/conversationStatus'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'

type Job = { reading: boolean; error?: string }
const jobs = new WeakMap<OpenProjectSession, Signal<Job>>()
function jobFor(opening: OpenProjectSession) {
  let job = jobs.get(opening)
  if (!job) {
    job = signal<Job>({ reading: false })
    jobs.set(opening, job)
  }
  return job
}

function GuideOption({
  path,
  number,
  sources,
  revision,
}: {
  path: string
  number: number
  sources: GuideSources
  revision: unknown
}) {
  const [detail, setDetail] = useState('')
  useEffect(() => {
    if (!path.endsWith('.md')) return
    const controller = new AbortController()
    const { signal } = controller
    // Source revisions include keystrokes in open files, so debounce index reads.
    const timer = setTimeout(() => {
      void sources
        .read(path, signal)
        .then((bytes) => {
          if (signal.aborted) return
          const index = parseGuideIndex(new TextDecoder().decode(bytes))
          if (isErr(index)) {
            setDetail('')
            return
          }
          const title = index.introduction
            .match(/^#\s+(.+)$/m)?.[1]
            ?.trim()
            .replace(/\s+assembly guide$/i, '')
          const label =
            title && !/^(?:assembly )?guide$/i.test(title)
              ? title
              : fsZds.basename(index.assembly)
          const count = index.steps.length
          setDetail(
            ' · ' + label + ' · ' + count + (count === 1 ? ' step' : ' steps')
          )
        })
        .catch(() => {
          if (!signal.aborted) setDetail('')
        })
    }, 250)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [path, sources, revision])
  return (
    <option value={number}>
      Guide {number}
      {detail}
    </option>
  )
}

function GuideStatus({ status }: { status?: ConversationStatus }) {
  const message =
    status === 'question'
      ? 'Zookeeper has a question. Answer it in chat to continue.'
      : status === 'interrupted' || status === 'error'
        ? 'The request stopped. Check chat before trying again.'
        : status === 'complete'
          ? 'The guide hasn’t appeared yet. Check chat for the latest reply.'
          : 'Your guide will open here when Zookeeper saves the steps.'
  return (
    <div role="status">
      <h3 className="mb-1 text-sm font-medium text-default">
        {status && status !== 'idle' && status !== 'working'
          ? 'Check chat'
          : 'Sent to Zookeeper'}
      </h3>
      <p>{message}</p>
    </div>
  )
}

function WorkspaceReader({
  src,
  sources,
  revision,
  engine,
}: {
  src: string
  sources: GuideSources
  revision: unknown
  engine: PageEngine
}) {
  useSignals()
  const engineRevision = engine.revision.value
  const [output, setOutput] = useState<PageResult | Error>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const load = async () => {
      const contents = new TextDecoder().decode(await sources.read(src, signal))
      if (src.endsWith('.md'))
        return readMarkdownGuide(src, contents, sources, engine, signal)
      return engine.execute({ ...sources, src, contents, signal })
    }
    const timer = setTimeout(() => {
      void load()
        .catch((cause: unknown) =>
          isErr(cause) ? cause : new Error(String(cause))
        )
        .then((result) => {
          if (!signal.aborted) setOutput(result)
        })
    }, 250)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [src, sources, revision, engine, engineRevision, attempt])
  if (isErr(output))
    return (
      <p role="alert" className="p-3">
        {output.message}{' '}
        <button type="button" onClick={() => retry((n) => n + 1)}>
          Retry
        </button>
      </p>
    )
  return output ? (
    <PageView
      result={output}
      markdown={src.endsWith('.md')}
      preferences={engine.preferences}
    />
  ) : (
    <p className="p-3" role="status">
      Opening guide…
    </p>
  )
}

export default function WorkspaceGuideArea({
  opening,
  active,
  engine,
  projects,
  editors,
  storage,
  lifetime,
}: ProjectAreaProps & {
  engine: PageEngine
  projects: ProjectSessionService | undefined
  editors: EditorsService | undefined
  storage: ProjectSourcesService
  lifetime: AbortSignal
}) {
  useSignals()
  const chat = useContext(ProjectZookeeperContext)
  const controller =
    chat?.opening === opening ? chat.controller.value : undefined
  const project = opening.project.value
  const root = project.contents.path
  const { guides, next } = useMemo(
    () => projectGuides(project.contents.children),
    [project.contents.children]
  )
  const [selection, select] = useState<{
    number: number
    request?: { conversationId?: string }
  }>()
  const guide = selection
    ? guides.find((item) => item.number === selection.number)
    : guides[0]
  const waiting = !guide ? selection?.request : undefined
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const sources = useMemo(
    (): GuideSources => ({
      projectRoot: root,
      async read(path, signal) {
        signal.throwIfAborted()
        opening.signal.throwIfAborted()
        const relative = getRelativePathIfContained(root, path)
        if (!relative)
          return Promise.reject(
            new Error('The guide must read files from its project.')
          )
        const buffer = editors?.editors
          .peek()
          .find(
            (e) => editors.openingFor(e) === opening && e.src.peek() === path
          )
        return buffer
          ? new TextEncoder().encode(buffer.contents.peek())
          : opening.files.readBytes(relative)
      },
      capture: (request) =>
        projects?.currentSession.peek() === opening && !opening.signal.aborted
          ? storage.capture(request)
          : Promise.resolve(new Error('The guide project has changed.')),
    }),
    [root, opening, storage, projects, editors]
  )
  const job = jobFor(opening)
  const editor = active?.editor
  const entry = editor?.src.value
  const relative = entry && getRelativePathIfContained(root, entry)
  function updateDraft(text: string) {
    if (!entry) return
    setDrafts((previous) => ({ ...previous, [entry]: text }))
  }
  const working =
    controller?.queue.value.length ||
    controller?.isClearingChat.value ||
    controller?.conversationDetails.value.get(
      controller.currentConversationId.value ?? ''
    )?.status === 'working'
  const reason = !project.metadata.readWriteAccess
    ? 'This project is read-only.'
    : !projects ||
        !controller ||
        controller.showManualConnect.value ||
        chat?.editor.value !== editor
      ? 'Connect Zookeeper to this project to generate a guide.'
      : working
        ? 'Zookeeper is working on this project.'
        : undefined

  async function generate(details: string) {
    if (
      !chat ||
      !controller ||
      !projects ||
      !editor ||
      !entry ||
      !relative ||
      job.peek().reading ||
      reason
    )
      return
    const cancelled = new AbortController()
    const signal = AbortSignal.any([opening.signal, lifetime, cancelled.signal])
    const reading = { reading: true }
    const reset = () => {
      if (job.peek() === reading) job.value = { reading: false }
    }
    job.value = reading
    signal.addEventListener('abort', reset, { once: true })
    const stop = effect(() => {
      if (
        projects.currentSession.value !== opening ||
        chat.controller.value !== controller ||
        chat.editor.value !== editor ||
        editor.src.value !== entry ||
        !opening.project.value.metadata.readWriteAccess
      )
        cancelled.abort()
    })
    try {
      const request = await prepareGuideRequest(
        sources,
        engine,
        entry,
        editor.contents.peek(),
        toWebSafePath(relative),
        signal,
        { number: next, details }
      )
      signal.throwIfAborted()
      if (isErr(request)) {
        job.value = { reading: false, error: request.message }
        return
      }
      if (
        projectGuides(opening.project.peek().contents.children).next !== next
      ) {
        job.value = {
          reading: false,
          error: 'The project guides changed. Try again.',
        }
        return
      }
      const mode = chat.settings.peek().current.peek().app.zookeeperMode
      controller.sendOrQueue(
        request.prompt,
        mode.project ?? mode.user,
        request.attachments
      )
      updateDraft('')
      select({
        number: next,
        request: { conversationId: controller.currentConversationId.peek() },
      })
    } catch (cause) {
      if (!signal.aborted)
        job.value = {
          reading: false,
          error: isErr(cause) ? cause.message : String(cause),
        }
    } finally {
      stop()
      signal.removeEventListener('abort', reset)
      reset()
    }
  }

  return (
    <>
      {(guides.length > 0 || waiting) && (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b b-4 p-2 text-xs">
          {guides.length > 0 && (
            <select
              aria-label="Saved assembly guides"
              className="min-w-0 flex-[1_1_5rem] rounded border b-4 bg-2 p-1 text-default"
              value={guide?.number ?? 0}
              disabled={job.value.reading}
              onChange={(event) =>
                select({ number: Number(event.target.value) })
              }
            >
              {!guide && (
                <option value={0}>
                  {waiting ? 'Requested guide' : 'New guide'}
                </option>
              )}
              {guides.map((item) => (
                <GuideOption
                  key={item.path}
                  {...item}
                  sources={sources}
                  revision={storage.revision.value}
                />
              ))}
            </select>
          )}
          <button
            type="button"
            className="m-0 ml-auto flex items-center gap-1 rounded border-0 bg-ml-green px-2 py-1 text-xs font-medium text-black hover:bg-ml-green/90 disabled:opacity-50"
            disabled={!guide && !waiting}
            onClick={() => select({ number: 0 })}
          >
            <CustomIcon name="plus" className="h-3.5 w-3.5" aria-hidden />
            New guide
          </button>
        </div>
      )}
      {guide ? (
        <WorkspaceReader
          key={guide.path}
          src={guide.path}
          sources={sources}
          revision={storage.revision.value}
          engine={engine}
        />
      ) : (
        <GuideWelcome>
          {(descriptionId) =>
            waiting ? (
              <GuideStatus
                status={
                  waiting.conversationId && !controller?.queue.value.length
                    ? controller?.conversationDetails.value.get(
                        waiting.conversationId
                      )?.status
                    : undefined
                }
              />
            ) : !relative || !/\.kcl$/i.test(relative) ? (
              <p role="status">Open a KCL assembly to generate a guide.</p>
            ) : (
              <GuideComposer
                key={entry}
                model={toWebSafePath(relative)}
                descriptionId={descriptionId}
                details={drafts[entry ?? ''] ?? ''}
                setDetails={updateDraft}
                generate={generate}
                job={job.value}
                reason={reason}
              />
            )
          }
        </GuideWelcome>
      )}
    </>
  )
}

function GuideComposer({
  model,
  descriptionId,
  details,
  setDetails,
  generate,
  job,
  reason,
}: {
  model: string
  descriptionId: string
  details: string
  setDetails: (text: string) => void
  generate: (details: string) => Promise<void>
  job: Job
  reason?: string
}) {
  return (
    <>
      <p className="w-full truncate text-xs" title={model}>
        {model}
      </p>
      <textarea
        aria-label="Assembly guide details"
        className="w-full resize-y rounded-md border b-4 bg-2 p-2 text-default placeholder:text-2"
        rows={3}
        placeholder={guideSample}
        value={details}
        disabled={job.reading}
        onChange={(event) => setDetails(event.target.value)}
      />
      <p className="text-xs leading-snug">
        Leave blank to use the sample prompt.
      </p>
      <PaneEmptyStateButton
        icon="sparkles"
        className="max-w-full"
        aria-describedby={descriptionId}
        disabled={!!reason || job.reading}
        onClick={() => void generate(details)}
      >
        {job.reading ? 'Reading assembly…' : 'Generate guide'}
      </PaneEmptyStateButton>
      {job.error ? (
        <p role="alert">{job.error}</p>
      ) : (
        reason && <p role="status">{reason}</p>
      )}
    </>
  )
}
