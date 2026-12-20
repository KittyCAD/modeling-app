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
  readonly openFile?: (path: string) => void
  readonly active?: EditorAreaGroup
  readonly editors?: EditorsService
}

/** Call after loading a project or file. Existing tab pins remain explicit user overrides. */
export function pinProject(
  arrangement: Arrangement,
  placements: readonly string[],
  sessions: ProjectSessionService,
  project: Project,
  options: {
    openFile?: (path: string) => void
    file?: { editors: EditorsService; src: string; contents: string }
  } = {}
) {
  const { pins } = arrangement
  const targets = leaves(arrangement.get()).filter(
    (item) =>
      placements.includes(item.id) &&
      item.scope !== 'global' &&
      typeof pins.peek().get(item.id)?.source !== 'symbol'
  )
  if (!targets.length) return
  const claim = sessions.acquireProject(project)
  if (claim instanceof Error) return claim
  const { opening, release } = claim
  const { file } = options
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
    const view = editors.createAreaGroup(editor)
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
    openFile: options.openFile,
    active,
    editors: file?.editors,
    get label() {
      const title = opening.project.value.metadata.title
      return file ? title + ' / ' + file.src.split(/[\\/]/).pop() : title
    },
  }
  const next = new Map(pins.peek())
  for (const item of targets) {
    if (item.scope === 'file' && !active) next.delete(item.id)
    else next.set(item.id, { areaId: item.areaId, source })
  }
  pins.value = next
  function clear() {
    const remaining = new Map(pins.peek())
    for (const [id, pin] of remaining)
      if (pin.source === source) remaining.delete(id)
    pins.value = remaining
  }
  opening.signal.addEventListener('abort', clear)
  active?.editor.signal.addEventListener('abort', clear)
  // The last placement owns the lifetime, even while its workspace is off screen.
  effect(function () {
    const current = pins.value
    const items = leaves(arrangement.get())
    if (
      items.some((item) => {
        const pin = current.get(item.id)
        return pin?.source === source && pin.areaId === item.areaId
      })
    )
      return
    this.dispose()
    opening.signal.removeEventListener('abort', clear)
    active?.editor.signal.removeEventListener('abort', clear)
    if (active && !active.editor.signal.aborted)
      file?.editors.closeAreaGroup(active.id)
    release()
    if ([...current.values()].some((pin) => pin.source === source)) clear()
  })
}
