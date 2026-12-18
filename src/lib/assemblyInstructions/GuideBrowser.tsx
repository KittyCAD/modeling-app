import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useMemo, useState } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import { GuideWelcome } from '@src/lib/assemblyInstructions/GuideWelcome'
import { GuideReader } from '@src/lib/assemblyInstructions/GuideReader'
import type { Guide } from '@src/lib/assemblyInstructions/guide'
import {
  readAssembly,
  type Assembly,
} from '@src/lib/assemblyInstructions/model'
import {
  projectGuides,
  readJsonGuide,
  type SavedGuide,
} from '@src/lib/assemblyInstructions/projectGuides'
import {
  parseGuideIndex,
  readMarkdownGuide,
  type GuideSources,
} from '@src/lib/assemblyInstructions/markdownGuide'
import fsZds from '@src/lib/fs-zds'
import { PageView } from '@src/lib/javascriptPages/PageView'
import type { PageEngine } from '@src/lib/javascriptPages/engine'
import type { PageResult } from '@src/lib/javascriptPages/execute'
import type { FileEntry } from '@src/lib/project'
import { getProjectContents } from '@src/lib/projectSession/next/utils'
import { isErr } from '@src/lib/trap'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

function GuideOption({
  path,
  label,
  sources,
  revision,
}: {
  path: string
  label: string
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
    <option value={path}>
      {label}
      {detail}
    </option>
  )
}

type Result = PageResult | { guide: Guide; assembly: Assembly } | Error

function SavedGuideView({
  item,
  sources,
  revision,
  engine,
}: {
  item: SavedGuide
  sources: GuideSources
  revision: unknown
  engine: PageEngine
}) {
  useSignals()
  const engineRevision = engine.revision.value
  const [output, setOutput] = useState<Result>()
  const [attempt, retry] = useState(0)
  const [step, setStep] = useState<string>()
  const src = item.path
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let model: Assembly | undefined
    const load = async (): Promise<Result> => {
      if (item.jsonFiles) {
        const result = await readJsonGuide(
          src,
          item.jsonFiles,
          sources,
          engine,
          signal
        )
        if (isErr(result)) return result
        signal.throwIfAborted()
        const { bytes, owners } = result.geometry
        model = await readAssembly(bytes, owners)
        if (signal.aborted) model.dispose()
        return { guide: result.guide, assembly: model }
      }
      const contents = new TextDecoder().decode(await sources.read(src, signal))
      if (src.endsWith('.md'))
        return readMarkdownGuide(src, contents, sources, engine, signal)
      return engine.execute({ ...sources, src, contents, signal })
    }
    setOutput(undefined)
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
      model?.dispose()
    }
  }, [src, item, sources, revision, engine, engineRevision, attempt])
  if (isErr(output))
    return (
      <p role="alert" className="break-words p-3">
        Could not open {item.label}. {output.message}{' '}
        <button type="button" onClick={() => retry((n) => n + 1)}>
          Retry
        </button>
      </p>
    )
  if (!output)
    return (
      <p className="p-3" role="status">
        Opening guide…
      </p>
    )
  if ('guide' in output)
    return (
      <GuideReader
        compactNavigation
        {...output}
        initialStep={step}
        openStep={setStep}
        preferences={engine.preferences}
      />
    )
  return (
    <PageView
      result={output}
      markdown={src.endsWith('.md')}
      preferences={engine.preferences}
    />
  )
}

type GuideFiles = Pick<
  FileOperationsRegistryService,
  'exists' | 'stat' | 'readDirectory'
>

export function GuideBrowser({
  entries,
  sources,
  revision,
  engine,
  operations,
  sync,
}: {
  entries: readonly FileEntry[]
  sources: GuideSources
  revision: unknown
  engine: PageEngine
  operations?: GuideFiles
  sync?: (signal: AbortSignal) => Promise<void>
}) {
  const [selected, select] = useState<string>()
  const [scan, setScan] = useState<{
    tree: readonly FileEntry[]
    entries: readonly FileEntry[]
  }>()
  const [busy, setBusy] = useState(!!operations)
  const [error, setError] = useState('')
  const [request, refresh] = useState<{
    tree: readonly FileEntry[]
    manual: boolean
    sync?: (signal: AbortSignal) => Promise<void>
  }>({ tree: entries, manual: false })
  const guides = useMemo(
    () => projectGuides(scan?.tree === entries ? scan.entries : entries),
    [entries, scan]
  )
  const sourceRevision = useMemo(() => ({ revision, scan }), [revision, scan])
  const guide = guides.find((item) => item.path === selected) ?? guides[0]

  const root = sources.projectRoot
  useEffect(() => {
    if (!operations) return
    const controller = new AbortController()
    const { signal } = controller
    const { tree, manual, sync } = request
    async function discover(files: GuideFiles) {
      setBusy(true)
      setError('')
      try {
        if (manual) await sync?.(signal)
        signal.throwIfAborted()
        const path = fsZds.join(root, 'instructions')
        const directory = (await files.exists(path))
          ? [await getProjectContents(files, path, signal)]
          : []
        signal.throwIfAborted()
        // The pane can reopen before the project tree sees a new guide. Keep
        // this read local and defer to the next published tree.
        const known = new Set(projectGuides(tree).map((item) => item.path))
        if (
          manual ||
          projectGuides(directory).some((item) => !known.has(item.path))
        )
          setScan({ tree, entries: directory })
      } catch (cause) {
        if (!signal.aborted)
          setError(
            'Could not refresh guides. ' +
              (isErr(cause) ? cause.message : String(cause))
          )
      } finally {
        if (!signal.aborted) setBusy(false)
      }
    }
    void discover(operations)
    return () => controller.abort()
  }, [request, operations, root])

  return (
    <>
      {(guide || operations) && (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b b-4 p-2 text-xs">
          {guide && (
            <select
              aria-label="Saved assembly guides"
              className="min-w-0 flex-[1_1_5rem] rounded border b-4 bg-2 p-1 text-default"
              value={guide.path}
              onChange={(event) =>
                select(
                  event.target.value === guides[0]?.path
                    ? undefined
                    : event.target.value
                )
              }
            >
              {guides.map((item) => (
                <GuideOption
                  key={item.path}
                  {...item}
                  sources={sources}
                  revision={sourceRevision}
                />
              ))}
            </select>
          )}
          {operations && (
            <button
              type="button"
              className="ml-auto rounded p-1 hover:bg-3"
              aria-label="Refresh assembly guides"
              title="Refresh assembly guides"
              disabled={busy}
              onClick={() => refresh({ tree: entries, manual: true, sync })}
            >
              <CustomIcon name="refresh" className="h-4 w-4" aria-hidden />
            </button>
          )}
        </div>
      )}
      {operations && busy && (request.manual || !guide) && (
        <p role="status" className="px-3 py-1 text-xs">
          {request.manual ? 'Refreshing guides…' : 'Looking for saved guides…'}
        </p>
      )}
      {error && (
        <p role="alert" className="break-words p-3">
          {error}
        </p>
      )}
      {guide ? (
        <SavedGuideView
          key={guide.path}
          item={guide}
          engine={engine}
          sources={sources}
          revision={revision}
        />
      ) : !error && !(operations && busy) ? (
        <GuideWelcome project />
      ) : null}
    </>
  )
}
