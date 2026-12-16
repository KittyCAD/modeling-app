import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useRef, useState } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { editorsService } from '@src/lib/editors/registry/contract'
import { assertProjectPathWithoutSymlinks } from '@src/lib/fileSystem/projectPath'
import { getRelativePathIfContained } from '@src/lib/paths'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import {
  recentProjectHref,
  newWorkspaceTabHistory,
} from '@src/lib/workspaces/tabs'
import {
  homeProjectActionsService,
  homeProjectEntriesFacet,
  homeProjectLoadingLibraryIdsFacet,
} from '@src/registry/contracts/homeProjects'
import { getHomeProjectDisplayName } from '@src/lib/homeProjects'
import { Link } from 'react-router-dom'
import {
  capturePart,
  partExtension,
  readImports,
  type Part,
} from '@src/lib/manufacturing/part'
import styles from './Factory.module.css'

export interface Binding {
  opening: OpenProjectSession
  activePath?: string
}

function Projects() {
  useSignals()
  const { registry } = useApp()
  const [query, search] = useState('')
  const entries = registry.observe(homeProjectEntriesFacet).value
  const actions = registry.optional(homeProjectActionsService)
  const loading =
    registry.observe(homeProjectLoadingLibraryIdsFacet).value.length > 0
  const projects = entries
    .toSorted((a, b) => (b.modified ?? 0) - (a.modified ?? 0))
    .flatMap((project) => {
      const href = recentProjectHref(project)
      const name = getHomeProjectDisplayName(project)
      if (
        !href ||
        !actions?.canOpen(project, true) ||
        actions.pendingActions.value.has(project.id) ||
        !name.toLowerCase().includes(query.toLowerCase())
      )
        return []
      const params = new URLSearchParams({
        workspace:
          project.kclFileCount === 0 && !project.defaultFile
            ? 'manufacture-project'
            : 'manufacture-kcl',
      })
      return [
        <Link
          key={project.id}
          to={href + '?' + params.toString()}
          state={newWorkspaceTabHistory}
          className={styles.row}
        >
          <CustomIcon
            name="folder"
            className="h-5 w-5 shrink-0 text-primary"
            aria-hidden
          />
          <span className="flex-1 truncate">{name}</span>
          <span className="text-xs text-2">
            {project.localProjectPath ? 'Local' : 'Cloud'}
          </span>
          <CustomIcon
            name="arrowRight"
            className="h-4 w-4 shrink-0 text-2"
            aria-hidden
          />
        </Link>,
      ]
    })
  return (
    <section className={styles.stack}>
      <h3 className={styles.caption}>Open a project in KCL</h3>
      {entries.length > 5 && (
        <input
          type="search"
          aria-label="Search projects"
          value={query}
          onChange={(event) => search(event.target.value)}
          placeholder="Search projects"
        />
      )}
      <div className={styles.projectList}>
        {projects.length ? (
          projects
        ) : (
          <span className="text-2">
            {loading
              ? 'Loading projects…'
              : query
                ? 'No matching projects.'
                : 'No projects available.'}
          </span>
        )}
      </div>
    </section>
  )
}

export function PartPicker({
  binding,
  select,
}: {
  binding?: Binding
  select: (part: Part) => void
}) {
  useSignals()
  const app = useApp()
  const [dragging, setDragging] = useState(false)
  const [path, setPath] = useState<string>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const task = useRef<AbortController | undefined>(undefined)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => () => task.current?.abort(), [])
  const project = binding?.opening.project.value
  const root = project?.contents.path
  const paths = new Map<string, string>()
  if (root) {
    for (const entry of app.registry
      .required(projectSessionService)
      .listFiles()) {
      const relative = getRelativePathIfContained(root, entry.path)?.replaceAll(
        '\\',
        '/'
      )
      if (
        relative &&
        partExtension.test(relative) &&
        entry.metadata?.type !== 'symlink' &&
        !/(^|\/)\./.test(relative)
      )
        paths.set(relative, entry.path)
    }
  }
  const current = path ?? binding?.activePath ?? project?.metadata.defaultFile
  const selected =
    current && paths.has(current) ? current : paths.keys().next().value
  async function prepare(
    source: string,
    entry: string,
    read: (path: string) => Promise<Blob | undefined>
  ) {
    task.current?.abort()
    const controller = new AbortController()
    task.current = controller
    setBusy(true)
    setError('')
    try {
      const result = await capturePart(
        source,
        entry,
        (path) => {
          controller.signal.throwIfAborted()
          return read(path)
        },
        async (data) => readImports(await app.wasmPromise)(data)
      )
      if (controller.signal.aborted || binding?.opening.signal.aborted) return
      if (result instanceof Error) setError(result.message)
      else select(result)
    } catch {
      if (!controller.signal.aborted)
        setError(
          'Could not read the part. Check your files and reopen the project.'
        )
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  function chooseFile(files: FileList | null) {
    if (busy) return
    if (!files || files.length !== 1) {
      setError('Choose one part per Factory job.')
      return
    }
    const file = files[0]
    void prepare('Selected file', file.name, async (path) =>
      path === file.name ? new Blob([await file.arrayBuffer()]) : undefined
    )
  }
  function chooseProjectPart() {
    if (!binding || !selected || !root || !project) return
    const { opening } = binding
    const working = new Map<string, string>()
    for (const editor of app.registry.required(editorsService).editors.peek()) {
      const src = editor.src.peek()
      if (editor.opening === opening && src && /\.kcl$/i.test(src))
        working.set(src, editor.contents.peek())
    }
    void prepare(project.metadata.title, selected, async (name) => {
      const absolute = paths.get(name)
      if (!absolute) return
      opening.signal.throwIfAborted()
      await assertProjectPathWithoutSymlinks(app.fileOperations, root, absolute)
      const text = working.get(absolute)
      return new Blob([text ?? (await opening.files.readBytes(name)).slice()])
    })
  }
  return (
    <div className={styles.sections}>
      {binding && (
        <section className={styles.stack}>
          <h3 className={styles.caption}>{project?.metadata.title}</h3>
          {selected ? (
            <>
              <label>
                Project part
                <select
                  value={selected}
                  onChange={(event) => setPath(event.target.value)}
                  disabled={busy}
                >
                  {[...paths.keys()].map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
              </label>
              <span className="text-2">
                Choose one solid body. This copy includes current KCL edits and
                imports. Later changes won’t affect it.
              </span>
              <button
                className={styles.primary}
                type="button"
                disabled={busy}
                onClick={chooseProjectPart}
              >
                Use project part
              </button>
            </>
          ) : (
            <span className="text-2">
              This project has no KCL or STEP files.
            </span>
          )}
        </section>
      )}
      <div
        className={styles.drop}
        data-dragging={dragging}
        onDragOver={(event) => {
          event.preventDefault()
          event.stopPropagation()
          event.dataTransfer.dropEffect = 'copy'
          setDragging(true)
        }}
        onDragLeave={(event) => {
          if (
            !(
              event.relatedTarget instanceof Node &&
              event.currentTarget.contains(event.relatedTarget)
            )
          )
            setDragging(false)
        }}
        onDrop={(event) => {
          event.preventDefault()
          event.stopPropagation()
          setDragging(false)
          chooseFile(event.dataTransfer.files)
        }}
      >
        <CustomIcon name="model" className="h-9 w-9 text-primary" aria-hidden />
        <strong>Drop a part here</strong>
        <span className="text-2">
          One STEP, STP or standalone KCL file with a single solid body
        </span>
        <input
          hidden
          ref={input}
          type="file"
          aria-label="Part file"
          accept=".step,.stp,.kcl"
          onChange={(event) => {
            chooseFile(event.target.files)
            event.target.value = ''
          }}
        />
        <button
          className={styles.primary}
          type="button"
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          Choose file
        </button>
      </div>
      {busy && <div role="status">Reading part…</div>}
      {error && <div role="alert">{error}</div>}
      {!binding && <Projects />}
    </div>
  )
}
