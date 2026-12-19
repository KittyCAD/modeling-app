import { isErr } from '@src/lib/trap'
import { signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { assertProjectPathWithoutSymlinks } from '@src/lib/fileSystem/projectPath'
import {
  capturePart,
  isProjectPdf,
  partExtension,
  readImports,
  stepExtension,
  type Part,
} from '@src/lib/manufacturing/part'
import {
  FileUploadHelp,
  ModelError,
  StepUploadHelp,
} from '@src/lib/manufacturing/Portal'
import { savedPart } from '@src/lib/manufacturing/project'
import { checkBodies } from '@src/lib/manufacturing/bodyCheck'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import type { FileEntry } from '@src/lib/project'
import { projectFilePathParts } from '@src/lib/pathUtils'
import { getRelativePathIfContained } from '@src/lib/paths'
import {
  projectSessionService,
  type OpenProjectSession,
} from '@src/lib/projectSession/next/contract'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import styles from './Factory.module.css'

export interface Binding {
  opening: OpenProjectSession
  activePath?: string
}

interface PickerProps {
  binding?: Binding
  revision?: boolean
  select: (part: Part, projectRoot: string) => void
}

function projectFiles(root: string, files: readonly FileEntry[]) {
  const paths = new Map<string, string>()
  const pdfs: string[] = []
  for (const entry of files) {
    const relative = getRelativePathIfContained(root, entry.path)?.replaceAll(
      '\\',
      '/'
    )
    if (
      !relative ||
      entry.metadata?.type === 'symlink' ||
      /(^|\/)\./.test(relative)
    )
      continue
    if (isProjectPdf(relative)) pdfs.push(relative)
    if (
      partExtension.test(relative) &&
      projectFilePathParts(relative) &&
      !/["\r\n]/.test(relative)
    )
      paths.set(relative, entry.path)
  }
  return { paths, pdfs }
}

const changed = 'The model or quote changed. Try again.'

export function usePartPicker({
  binding,
  revision = false,
  select,
}: PickerProps) {
  useSignals()
  const app = useApp()
  const opening = binding?.opening
  const project = opening?.project.value
  const root = project?.contents.path
  const id = project?.storage?.projectId
  const current = binding?.activePath
  const session = app.registry.optional(projectSessionService)
  const tabs = app.registry.optional(workspaceTabsService)
  const factory = app.registry.optional(factoryService)
  const state = factory?.value
  const account = state && 'account' in state ? state.account : undefined
  const { paths, pdfs } = projectFiles(
    root ?? '',
    root &&
      opening &&
      !project?.version &&
      session?.currentSession.value === opening
      ? session.listFiles()
      : []
  )
  const entries = Array.from(paths.keys())
  const selected = current && paths.has(current) ? current : undefined
  const isStep = !!current && stepExtension.test(current)
  const scope = useMemo(
    () => ({ opening, current, account, revision, root, id }),
    [opening, current, account, revision, root, id]
  )
  const [localRead] = useState(() => signal<AbortSignal>())
  const readingPart = revision ? localRead : (account?.readingPart ?? localRead)
  const busy = !!readingPart.value
  const [status, setStatus] = useState<{
    scope: typeof scope
    error: string | Error
  }>()
  const task = useRef<{ scope: typeof scope; controller: AbortController }>(
    undefined
  )
  useLayoutEffect(
    () => () => {
      if (task.current?.scope === scope) task.current.controller.abort()
    },
    [scope]
  )

  async function chooseProjectPart(requestedEntry?: string) {
    const entry = requestedEntry ?? selected
    if (!opening || !entry || !root || !project || readingPart.peek()) return
    if (!paths.has(entry)) {
      setStatus({
        scope,
        error: 'Choose a saved KCL model from this project.',
      })
      return
    }
    const controller = new AbortController()
    const getTab = () => {
      const tabId = tabs?.activeId.peek()
      return tabs?.items.peek().find((item) => item.id === tabId)
    }
    const tab = getTab()
    const signal = AbortSignal.any([
      controller.signal,
      opening.signal,
      ...(account ? [account.lifetime] : []),
    ])
    if (signal.aborted) return
    const release = () => {
      if (task.current?.controller === controller) task.current = undefined
      if (readingPart.peek() === signal) readingPart.value = undefined
    }
    signal.addEventListener('abort', release, { once: true })
    task.current = { scope, controller }
    setStatus(undefined)
    readingPart.value = signal
    const stillOwnsSelection = () => {
      if (
        session?.currentSession.peek() !== opening ||
        opening.project.peek().version ||
        opening.project.peek().contents.path !== root ||
        opening.project.peek().storage?.projectId !== id ||
        app.registry.optional(factoryService)?.peek() !== state
      )
        return false
      if (!tabs) return true
      const active = getTab()
      return (
        tab?.scope !== 'global' &&
        tab?.opening === opening &&
        active?.scope !== 'global' &&
        active?.opening === opening &&
        active.id === tab.id &&
        active.scope === tab.scope &&
        active.file === tab.file &&
        (requestedEntry === undefined
          ? tab.scope === 'file' && tab.file === entry
          : current === undefined || tab.file === current)
      )
    }

    let error: string | Error | undefined
    try {
      signal.throwIfAborted()
      if (!stillOwnsSelection()) {
        error = changed
        return
      }
      if (id && !account) {
        error = 'Sign in to use a saved project.'
        return
      }
      const part =
        id && account
          ? await savedPart(
              account.clientFor(signal),
              account.orgId,
              id,
              root,
              entry,
              revision
            )
          : await capturePart(
              project.metadata.title,
              entry,
              async (name) => {
                signal.throwIfAborted()
                const absolute = paths.get(name)
                if (!absolute) return
                await assertProjectPathWithoutSymlinks(
                  app.fileOperations,
                  root,
                  absolute
                )
                signal.throwIfAborted()
                if (!stillOwnsSelection()) return
                return new Blob([(await opening.files.readBytes(name)).slice()])
              },
              async (data) => readImports(await app.wasmPromise)(data),
              { root, pdfs }
            )
      if (signal.aborted) return
      const validChoice = () =>
        stillOwnsSelection() &&
        (opening.project.peek().contents.children ===
          project.contents.children ||
          (session && projectFiles(root, session.listFiles()).paths.has(entry)))
      if (!validChoice()) {
        error = changed
        return
      }
      if (isErr(part)) {
        error = part.message
        return
      }
      if (revision || requestedEntry === undefined) {
        select(part, root)
        return
      }
      if (!account) {
        error = 'Sign in to use a saved project.'
        return
      }
      // Check only the selected model. Submission checks the latest save again.
      const checked = await checkBodies(
        app,
        account.clientFor(signal),
        [part],
        signal
      )
      if (signal.aborted) return
      if (!validChoice()) error = changed
      else if (isErr(checked)) error = checked
      else {
        const { pdfs, transferToOrgId } = part.project
        select(
          {
            source: part.source,
            entry,
            files: [],
            project: { root, id, pdfs, transferToOrgId },
          },
          root
        )
      }
    } catch {
      error =
        'Could not read the part. Check your files and reopen the project.'
    } finally {
      signal.removeEventListener('abort', release)
      if (!signal.aborted && error) setStatus({ scope, error })
      release()
    }
  }

  return {
    selected,
    entries,
    chooseProjectPart,
    isStep,
    busy,
    error: status?.scope === scope ? status.error : undefined,
    project,
    hasParts: paths.size > 0,
  }
}

export function PartPicker({
  action = 'Use this model',
  alreadyInJob,
  ...props
}: PickerProps & { action?: string; alreadyInJob?: boolean }) {
  const {
    selected,
    chooseProjectPart,
    busy,
    error,
    project,
    hasParts,
    isStep,
  } = usePartPicker(props)
  return (
    <div className={styles.sections}>
      <section className={styles.stack}>
        {project && (
          <h3 className={styles.caption}>{project.metadata.title}</h3>
        )}
        {selected ? (
          <>
            <div className={styles.row}>
              <CustomIcon
                name="model"
                className="h-5 w-5 shrink-0 text-primary"
                aria-hidden
              />
              <span className="min-w-0 break-all">{selected}</span>
            </div>
            <span className="text-xs text-2">
              {alreadyInJob
                ? 'This model is already in this job. Choose another model or edit the existing part.'
                : 'Use a model with one solid body. Only saved files are included.'}
            </span>
            <ActionButton
              Element="button"
              variant="primary"
              type="button"
              disabled={busy || alreadyInJob}
              onClick={() => void chooseProjectPart()}
            >
              {action}
            </ActionButton>
          </>
        ) : (
          <>
            <span className="text-2">
              {!project
                ? 'Open a project from Libraries and select a KCL model in Project Files.'
                : hasParts
                  ? 'Select a KCL model in Project Files.'
                  : 'Open a project with the KCL model you want to quote.'}
            </span>
            {isStep ? <StepUploadHelp /> : <FileUploadHelp />}
          </>
        )}
      </section>
      {busy && <output>Analyzing part…</output>}
      {error && <ModelError issue={error} />}
    </div>
  )
}
