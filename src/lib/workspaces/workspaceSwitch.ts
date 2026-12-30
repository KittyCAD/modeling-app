import { transitionWorkspace } from '@src/lib/workspaces/workspaceTransition'
import { reportRejection } from '@src/lib/trap'
import type { WorkspaceSelection } from '@src/lib/workspaces/tabs'
import type { Arrangement } from '@src/lib/workspaces/layout'

// Routing can finish before React mounts the destination Workspace.
async function selectedArrangement(
  selection: WorkspaceSelection,
  tabId: string,
  id: string,
  previous: Arrangement
) {
  const { promise, resolve } = Promise.withResolvers<Arrangement | undefined>()
  const timer = setTimeout(() => resolve(undefined), 3000)
  const unsubscribe = selection.subscribe((selected) => {
    if (!selected) return
    if (selected.tabId !== tabId) resolve(undefined)
    else if (selected.workspace.id === id) resolve(selected.arrangement)
    else if (selected.arrangement !== previous) resolve(undefined)
  })
  try {
    return await promise
  } finally {
    clearTimeout(timer)
    unsubscribe()
  }
}

export async function switchWorkspace(
  selection: WorkspaceSelection,
  id: string,
  options?: {
    file?: string
    areaId?: string
    changed?: (applied: boolean) => void
  }
) {
  const current = selection.peek()
  if (!current) return
  const { tabId, arrangement: previous, returnTo } = current
  if (options?.file && !current.openFile) return
  await transitionWorkspace(selection, current, id, () => {
    if (options?.file) {
      current.openFile?.(options.file, { workspace: id })
      return
    }
    return options?.areaId
      ? current.select(id, options.areaId)
      : current.select(id)
  })
  if (current.workspace.id === id) return
  const next = await selectedArrangement(selection, tabId, id, previous)
  if (!next || next === previous || selection.peek()?.arrangement !== next)
    return

  // The return step belongs to the Workspace we just reached. Replaying it
  // uses the live route so that a later file change cannot reopen an old file.
  function record(
    source: Arrangement,
    target: Arrangement,
    direction: 'new' | 'undo' | 'redo'
  ) {
    const destination = target.definition.id
    const restore = target === previous ? returnTo : undefined
    function available() {
      const active = selection.value
      return (
        active?.tabId === tabId &&
        active.arrangement === source &&
        (!restore || restore.available()) &&
        (active.options.some((item) => item.id === destination) ||
          (destination === 'home.preview' && !!active.projectHref))
      )
    }
    function arrive() {
      const active = selection.peek()
      if (active?.tabId !== tabId || active.arrangement !== target) return false
      entry = record(target, source, direction === 'redo' ? 'undo' : 'redo')
      return true
    }
    function run(): boolean | Promise<boolean> {
      const active = selection.peek()
      if (!active || !available()) return false
      const pending = transitionWorkspace(selection, active, destination, () =>
        restore ? restore.select() : active.select(destination)
      )
      if (!pending && selection.peek()?.arrangement === target) return arrive()
      return Promise.resolve(pending)
        .then(() => selectedArrangement(selection, tabId, destination, source))
        .then(arrive)
        .catch((error: unknown) => {
          reportRejection(error)
          return false
        })
    }
    return source.navigationStep(
      direction,
      { available, run },
      options?.changed
    )
  }
  let entry = record(next, previous, 'new')
  return {
    arrangement: next,
    canUndo: () => selection.value?.arrangement === next && entry.canUndo(),
    undo: () => entry.undo(),
  }
}
