import { pendingPartsOf } from '@src/lib/manufacturing/draft'
import { isErr } from '@src/lib/trap'
import { signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import {
  type ComponentPropsWithRef,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { assertProjectPathWithoutSymlinks } from '@src/lib/fileSystem/projectPath'
import {
  capturePart,
  EngineUnavailableError,
  isModelEntry,
  isProjectPdf,
  type Part,
  readImports,
} from '@src/lib/manufacturing/part'
import { FileUploadHelp, ModelError } from '@src/lib/manufacturing/Portal'
import { savedPart } from '@src/lib/manufacturing/project'
import { checkBodies } from '@src/lib/manufacturing/bodyCheck'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import type { FileEntry } from '@src/lib/project'
import { getRelativePathIfContained } from '@src/lib/paths'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import {
  projectSessionService,
  type OpenProjectSession,
} from '@src/lib/projectSession/next/contract'
import { listProjectFiles } from '@src/lib/projectSession/next/fileTree'
import styles from './Factory.module.css'
import partStyles from './PartsStep.module.css'

export interface Binding {
  opening: OpenProjectSession
  activePath?: string
}

interface PickerProps {
  binding?: Binding
  revision?: boolean
  select: (part: Part) => void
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
    if (isModelEntry(relative)) {
      paths.set(relative, entry.path)
    }
  }
  return { paths, pdfs }
}

function pickerFiles(binding?: Binding) {
  const project = binding?.opening.project.value
  const root = project?.contents.path
  const { paths, pdfs } = projectFiles(
    root ?? '',
    root && project && !project.version
      ? listProjectFiles(project.contents.children)
      : []
  )
  return { binding, project, paths, pdfs, entries: Array.from(paths.keys()) }
}

export type PickerFiles = ReturnType<typeof pickerFiles>

const changed = 'The model or quote changed. Try again.'

export function usePartPicker({
  binding: source,
  files: sharedFiles,
  revision = false,
  select,
  cardId,
}: Partial<PickerProps> & { cardId?: string; files?: PickerFiles }) {
  useSignals()
  const app = useApp()
  const files = sharedFiles ?? pickerFiles(source)
  const { binding, project, paths, pdfs, entries } = files
  const opening = binding?.opening
  const root = project?.contents.path
  const id = project?.storage?.projectId
  const current = binding?.activePath
  const factory = app.registry.optional(factoryService)
  const state = factory?.value
  const account = state && 'account' in state ? state.account : undefined
  const selected = current && paths.has(current) ? current : undefined
  const scope = useMemo(
    () => ({ opening, current, account, revision, root, id, cardId }),
    [opening, current, account, revision, root, id, cardId]
  )
  const [localRead] = useState(() => signal<AbortSignal>())
  const readingPart = account?.readingPart ?? localRead
  const cards = account && pendingPartsOf(account.draft.value)
  const card = cards?.find((item) => item.id === cardId)
  const busy = cardId ? !!card?.reading : !!readingPart.value
  const [status, setStatus] = useState<{
    scope: typeof scope
    error: string | Error
  }>()
  const task = useRef<{
    scope: typeof scope
    controller: AbortController
    signal: AbortSignal
  }>(undefined)
  useLayoutEffect(
    () => () => {
      if (task.current?.scope === scope) task.current.controller.abort()
    },
    [scope]
  )

  useLayoutEffect(() => {
    const active = task.current
    if (cardId && active && active.signal !== card?.reading)
      active.controller.abort()
  }, [cardId, card?.reading])

  async function chooseProjectPart(requestedEntry?: string) {
    const entry = requestedEntry ?? (cardId ? undefined : selected)
    if (!opening || !entry || !root || !project || readingPart.peek()) return
    if (cardId && (!account || !card || card.reading)) return
    if (!paths.has(entry)) {
      setStatus({
        scope,
        error: 'Choose a saved model from this project.',
      })
      return
    }
    // A following Area can change source before React delivers new props.
    const tabs = app.registry.optional(workspaceTabsService)
    const sessions = app.registry.optional(projectSessionService)
    const currentTab = () =>
      tabs?.items.peek().find((item) => item.id === tabs.activeId.peek())
    const startTab = currentTab()
    const controller = new AbortController()
    const signal = AbortSignal.any([
      controller.signal,
      opening.signal,
      ...(account ? [account.lifetime] : []),
    ])
    if (signal.aborted) return
    if (cardId && account) {
      const draft = account.draft.peek()
      if (pendingPartsOf(draft).find((item) => item.id === cardId) !== card)
        return
      const issue = account.startPartRead(draft, cardId, entry, signal, opening)
      if (issue) {
        setStatus({ scope, error: issue })
        return
      }
    }
    const release = () => {
      if (task.current?.controller === controller) task.current = undefined
      if (cardId) {
        if (signal.aborted) account?.finishPartRead(cardId, signal)
      } else if (readingPart.peek() === signal) readingPart.value = undefined
    }
    signal.addEventListener('abort', release, { once: true })
    task.current = { scope, controller, signal }
    setStatus(undefined)
    if (!cardId) readingPart.value = signal
    const stillOwnsSelection = () => {
      if (
        cardId &&
        account &&
        pendingPartsOf(account.draft.peek()).find((item) => item.id === cardId)
          ?.reading !== signal
      )
        return false
      if (
        opening.signal.aborted ||
        opening.project.peek().version ||
        opening.project.peek().contents.path !== root ||
        opening.project.peek().storage?.projectId !== id ||
        app.registry.optional(factoryService)?.peek() !== state
      )
        return false
      if (
        account?.draft.peek().opening !== opening &&
        (currentTab() !== startTab ||
          sessions?.currentSession.peek() !== opening)
      )
        return false
      return !signal.aborted && task.current?.controller === controller
    }

    function accept(part: Part) {
      if (cardId) account?.finishPartRead(cardId, signal, part)
      else select?.(part)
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
      const retry =
        revision && card?.part?.entry === entry && card.part.modelWarning
          ? card.part
          : undefined
      const part =
        retry ??
        (id && account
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
            ))
      if (signal.aborted) return
      const validChoice = () =>
        stillOwnsSelection() &&
        (opening.project.peek().contents.children ===
          project.contents.children ||
          projectFiles(
            root,
            listProjectFiles(opening.project.peek().contents.children)
          ).paths.has(entry))
      if (!validChoice()) {
        error = changed
        return
      }
      if (isErr(part)) {
        error = part.message
        return
      }
      if (requestedEntry === undefined) {
        accept(part)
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
        const modelWarning = checked.get(entry)?.modelWarning
        const { pdfs, transferToOrgId } = part.project
        accept(
          revision
            ? { ...part, modelWarning }
            : {
                source: part.source,
                entry,
                modelWarning,
                files: [],
                project: { root, id, pdfs, transferToOrgId },
              }
        )
      }
    } catch {
      error =
        'Could not read the part. Check your files and reopen the project.'
    } finally {
      signal.removeEventListener('abort', release)
      release()
      if (!signal.aborted && error) {
        if (cardId) account?.finishPartRead(cardId, signal, error)
        else setStatus({ scope, error })
      }
    }
  }

  return {
    selected,
    clearError: () => setStatus(undefined),
    files,
    entries,
    chooseProjectPart,
    busy,
    cards,
    error: status?.scope === scope ? status.error : card?.issue,
    project,
    hasParts: paths.size > 0,
  }
}

export function ProjectFilesSelect({
  entries,
  ...props
}: ComponentPropsWithRef<'select'> & { entries: readonly string[] }) {
  return (
    <label className={partStyles.picker}>
      Project Files
      <span className={partStyles.selectWrap}>
        <CustomIcon className={partStyles.modelIcon} name="model" aria-hidden />
        <select {...props}>
          <option value="">Select a KCL, STEP, or STP model</option>
          {entries.map((entry) => (
            <option key={entry} value={entry}>
              {entry}
            </option>
          ))}
        </select>
      </span>
    </label>
  )
}

export function RevisionModelPicker({
  files,
  model,
  otherParts,
  select,
  onBack,
}: {
  files: PickerFiles
  model: Part
  otherParts: readonly Part[]
  select: (part: Part) => void
  onBack: () => void
}) {
  const {
    cards,
    entries,
    chooseProjectPart,
    busy,
    error,
    clearError,
    project,
  } = usePartPicker({ files, select, revision: true })
  const linked =
    project?.storage?.projectId &&
    project.storage.projectId === model.project.id
  const available = linked
    ? entries.filter(
        (entry) =>
          !cards?.some((card) => card.entry === entry) &&
          !otherParts.some((part) => part.entry === entry)
      )
    : []
  const errorId = useId()
  const [choice, choose] = useState(model.entry)
  const selected = available.includes(choice) ? choice : ''
  return (
    <div className={styles.stack}>
      <ProjectFilesSelect
        autoFocus
        aria-describedby={error ? errorId : undefined}
        aria-invalid={!!error && !(error instanceof EngineUnavailableError)}
        entries={available}
        value={selected}
        disabled={busy || !available.length}
        aria-busy={busy}
        onChange={(event) => {
          clearError()
          choose(event.currentTarget.value)
        }}
      />
      {error && (
        <ModelError issue={error} id={errorId} className={partStyles.message} />
      )}
      {!available.length && (
        <p className={partStyles.note}>
          {linked
            ? 'No other saved models are available in this project.'
            : 'Open the linked project to replace this model.'}
        </p>
      )}
      <div className={partStyles.actions}>
        <ActionButton
          Element="button"
          variant="primary"
          type="button"
          disabled={busy || !selected}
          onClick={() => {
            if (selected) void chooseProjectPart(selected)
          }}
        >
          Use this model
        </ActionButton>
        <ActionButton
          Element="button"
          type="button"
          variant="secondary"
          onClick={onBack}
        >
          Cancel
        </ActionButton>
      </div>
      {busy && <output>Analyzing part…</output>}
    </div>
  )
}

export function PartPicker(props: PickerProps) {
  const { selected, chooseProjectPart, busy, error, project, hasParts } =
    usePartPicker(props)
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
              Use a model with one solid body. Only saved files are included.
            </span>
            <ActionButton
              Element="button"
              variant="primary"
              type="button"
              disabled={busy}
              onClick={() => void chooseProjectPart()}
            >
              Use this model
            </ActionButton>
          </>
        ) : (
          <>
            <span className="text-2">
              {!project
                ? 'Open a project from Libraries and select a KCL, STEP, or STP model in Project Files.'
                : hasParts
                  ? 'Select a KCL, STEP, or STP model in Project Files.'
                  : 'Open a project with the KCL, STEP, or STP model you want to quote.'}
            </span>
            {!hasParts && <FileUploadHelp />}
          </>
        )}
      </section>
      {busy && <output>Analyzing part…</output>}
      {error && <ModelError issue={error} />}
    </div>
  )
}
