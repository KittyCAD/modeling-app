import { effect, signal, type Signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { useContext, useEffect, useMemo, useState } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { PaneEmptyStateButton } from '@src/components/PaneEmptyStateButton'
import { GuideWelcome } from '@src/lib/assemblyInstructions/GuideWelcome'
import { prepareGuideRequest } from '@src/lib/assemblyInstructions/generateGuide'
import {
  guideSample,
  projectGuides,
} from '@src/lib/assemblyInstructions/guidePrompt'
import {
  readMarkdownGuide,
  type GuideSources,
} from '@src/lib/assemblyInstructions/markdownGuide'
import type { EditorsService } from '@src/lib/editors/registry/contract'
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
    requested?: boolean
  }>()
  const guide = selection
    ? guides.find((item) => item.number === selection.number)
    : guides[0]
  const waiting = !guide && selection?.requested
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
          .find((e) => e.opening === opening && e.src.peek() === path)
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
      select({ number: next, requested: true })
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
      {guide && (
        <AreaMenu>
          <button
            type="button"
            aria-label="New assembly guide"
            title="New assembly guide"
            className="m-0 rounded border-0 bg-transparent p-1 text-default hover:bg-3"
            onClick={() => select({ number: 0 })}
          >
            <CustomIcon name="plus" className="h-4 w-4" aria-hidden />
          </button>
        </AreaMenu>
      )}
      {guides.length > 0 && (!guide || guides.length > 1) && (
        <div className="flex shrink-0 border-b b-4 p-2 text-sm">
          <select
            aria-label="Saved assembly guides"
            className="min-w-0 flex-1 rounded border b-4 bg-2 p-1 text-default"
            value={guide?.number ?? 0}
            disabled={job.value.reading}
            onChange={(event) => select({ number: Number(event.target.value) })}
          >
            {!guide && (
              <option value={0}>
                {waiting ? 'Requested guide' : 'New assembly guide'}
              </option>
            )}
            {guides.map((item) => (
              <option key={item.path} value={item.number}>
                Guide {item.number}
              </option>
            ))}
          </select>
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
              <>
                <p role="status">
                  Sent to Zookeeper. Your guide will appear here when the steps
                  are saved.
                </p>
                <button
                  type="button"
                  className="rounded border b-4 bg-2 px-3 py-1 text-default"
                  onClick={() => select({ number: 0 })}
                >
                  New assembly guide
                </button>
              </>
            ) : !relative || !/\.kcl$/i.test(relative) ? (
              <p role="status">Open a KCL assembly to generate a guide.</p>
            ) : (
              <GuideComposer
                key={entry}
                model={toWebSafePath(relative)}
                descriptionId={descriptionId}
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
  generate,
  job,
  reason,
}: {
  model: string
  descriptionId: string
  generate: (details: string) => Promise<void>
  job: Job
  reason?: string
}) {
  const [details, setDetails] = useState('')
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
