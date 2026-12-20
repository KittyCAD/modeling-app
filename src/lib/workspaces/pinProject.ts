import { effect } from '@preact/signals-core'
import type {
  EditorsService,
  EditorAreaGroup,
} from '@src/lib/editors/registry/contract'
import type {
  OpenProjectSession,
  ProjectSessionService,
} from '@src/lib/projectSession/next/contract'
import type { Project } from '@src/lib/projectSession/next/types'
import { leaves, type Arrangement } from '@src/lib/workspaces/layout'

/** A workspace can pin several placements to one opening without a source tab. */
export interface HeadlessSource {
  readonly id: string
  readonly label: string
  readonly opening: OpenProjectSession
  readonly primaryPlacement?: string
  readonly openFile?: (path: string, newTab?: boolean) => void
  readonly active?: EditorAreaGroup
  readonly editors?: EditorsService
}

/** Call after loading a project or file. Existing tab pins remain explicit user overrides. */
export function pinProject(
  arrangement: Arrangement,
  sessions: ProjectSessionService,
  project: Project,
  options: {
    openFile?: (
      path: string,
      opening: OpenProjectSession,
      newTab?: boolean
    ) => void
    file?: { editors: EditorsService; src: string; contents: string }
  } = {}
) {
  const { projectSelection } = arrangement
  const targets = leaves(arrangement.get()).filter(
    (item) => item.binding === 'selection'
  )
  if (!targets.length) return
  const claim = sessions.acquireProject(project)
  if (claim instanceof Error) return claim
  const { opening, release } = claim
  const { file } = options
  const primary = targets.find((item) => item.scope === 'file')
  let active: EditorAreaGroup | undefined
  if (file) {
    const { editors, src, contents } = file
    const existing = editors.editors
      .peek()
      .find(
        (editor) =>
          editors.openingFor(editor) === opening && editor.src.peek() === src
      )
    const editor = existing ?? editors.openEditor(src, contents, opening)
    if (editor instanceof Error) {
      release()
      return editor
    }
    const view = editors.createAreaGroup(editor, primary?.areaId)
    if (view instanceof Error) {
      if (!existing) editors.closeEditor(editor.id)
      release()
      return view
    }
    active = view
  }
  const source: HeadlessSource = {
    id: crypto.randomUUID(),
    opening,
    primaryPlacement: primary?.id,
    openFile:
      options.openFile &&
      ((path, newTab) => options.openFile?.(path, opening, newTab)),
    active,
    editors: file?.editors,
    get label() {
      const title = opening.project.value.metadata.title
      return file ? title + ' / ' + file.src.split(/[\\/]/).pop() : title
    },
  }
  projectSelection.value = source
  function clear() {
    if (projectSelection.peek() === source) projectSelection.value = undefined
  }
  opening.signal.addEventListener('abort', clear)
  active?.editor.signal.addEventListener('abort', clear)
  // The last placement owns the lifetime, even while its workspace is off screen.
  effect(function () {
    if (projectSelection.value === source && arrangement.followsSelection.value)
      return
    this.dispose()
    opening.signal.removeEventListener('abort', clear)
    active?.editor.signal.removeEventListener('abort', clear)
    if (active && !active.editor.signal.aborted)
      file?.editors.closeAreaGroup(active.id)
    release()
    clear()
  })
}
