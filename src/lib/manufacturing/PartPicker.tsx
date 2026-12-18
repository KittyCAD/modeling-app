import { ActionButton } from '@src/components/ActionButton'
import { getActionButtonClasses } from '@src/components/actionButtonStyles'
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

interface PickerProps {
  binding?: Binding
  select: (part: Part, projectRoot?: string) => void
}

export function usePartPicker({ binding, select }: PickerProps) {
  useSignals()
  const app = useApp()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const task = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => task.current?.abort(), [])
  const project = binding?.opening.project.value
  const root = project?.contents.path
  const paths = new Map<string, string>()
  const session = app.registry.optional(projectSessionService)
  if (root && binding && session?.currentSession.value === binding.opening) {
    for (const entry of session.listFiles()) {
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
  const current = binding?.activePath
  const selected = current && paths.has(current) ? current : undefined
  async function prepare(
    source: string,
    entry: string,
    read: (path: string) => Promise<Blob | undefined>,
    projectRoot?: string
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
      else select(result, projectRoot)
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
      setError(
        'Choose one model file. For a KCL assembly with imports, open its project instead.'
      )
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
    const editors = app.registry.required(editorsService)
    for (const editor of editors.editors.peek()) {
      const src = editor.src.peek()
      if (editors.openingFor(editor) === opening && src && /\.kcl$/i.test(src))
        working.set(src, editor.contents.peek())
    }
    void prepare(
      project.metadata.title,
      selected,
      async (name) => {
        const absolute = paths.get(name)
        if (!absolute) return
        opening.signal.throwIfAborted()
        await assertProjectPathWithoutSymlinks(
          app.fileOperations,
          root,
          absolute
        )
        const text = working.get(absolute)
        return new Blob([text ?? (await opening.files.readBytes(name)).slice()])
      },
      root
    )
  }
  return {
    selected,
    projectParts: [...paths.keys()],
    chooseProjectPart,
    chooseFile,
    busy,
    error,
    project,
    hasParts: paths.size > 0,
  }
}

export function PartPicker({ binding, select }: PickerProps) {
  const {
    selected,
    chooseProjectPart,
    chooseFile,
    busy,
    error,
    project,
    hasParts,
  } = usePartPicker({ binding, select })
  return (
    <div className={styles.sections}>
      {binding && (
        <section className={styles.stack}>
          <h3 className={styles.caption}>{project?.metadata.title}</h3>
          {selected ? (
            <>
              <div className={styles.row}>
                <CustomIcon
                  name="model"
                  className="h-5 w-5 shrink-0 text-primary"
                  aria-hidden
                />
                <span className="min-w-0">{selected}</span>
              </div>
              <span className="text-xs text-2">
                Use a part or assembly. The copy includes your current edits and
                imports.
              </span>
              <ActionButton
                Element="button"
                variant="primary"
                type="button"
                disabled={busy}
                onClick={chooseProjectPart}
              >
                Use this model
              </ActionButton>
            </>
          ) : (
            <span className="text-2">
              {hasParts
                ? 'Select a KCL or STEP model in Project Files.'
                : 'This project has no KCL or STEP files.'}
            </span>
          )}
        </section>
      )}
      <PartDropzone
        chooseFile={chooseFile}
        busy={busy}
        secondary={!!selected}
      />
      {busy && <div role="status">Reading part…</div>}
      {error && <div role="alert">{error}</div>}
    </div>
  )
}

export function PartDropzone({
  chooseFile,
  busy,
  secondary,
  compact,
}: {
  chooseFile: (files: FileList | null) => void
  busy: boolean
  secondary?: boolean
  compact?: boolean
}) {
  const [dragging, setDragging] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  return (
    <div
      className={compact ? styles.quickDrop : styles.drop}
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
      {compact ? (
        <span>
          <strong>Drop a model</strong>
          <span className="block text-xs text-2">STEP or standalone KCL</span>
        </span>
      ) : (
        <>
          <CustomIcon name="import" className="size-10 text-2" aria-hidden />
          <div>
            <h3 className={styles.caption}>Drop a part or assembly here</h3>
            <div className="mt-1 text-xs text-2">
              STEP, STP or standalone KCL.
              <br />
              For KCL with imports, open the project.
            </div>
          </div>
        </>
      )}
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
        className={
          compact
            ? styles.secondary
            : getActionButtonClasses({
                variant: secondary ? 'secondary' : 'primary',
              })
        }
        type="button"
        disabled={busy}
        onClick={() => input.current?.click()}
      >
        Choose file
      </button>
    </div>
  )
}
