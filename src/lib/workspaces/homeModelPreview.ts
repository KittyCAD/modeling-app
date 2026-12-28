import type { FileLock } from '@src/lib/workspaces/fileLocks'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { toProjectRelativePath } from '@src/lib/paths'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import {
  leaves,
  updateLayout,
  type Arrangement,
} from '@src/lib/workspaces/layout'
import { insertArea, removeArea } from '@src/lib/workspaces/layoutEdits'
import {
  area,
  homeModelColumn,
  newProjectHome,
} from '@src/lib/workspaces/presets'
import {
  isHomePreview,
  selectedTab,
  type createWorkspaceTabs,
} from '@src/lib/workspaces/tabs'

const modeling = 'kcl.modeling'

// Only the lock installed by this preview may be retargeted on a later turn.
// An unlocked or manually relocked Area belongs to the user.
const viewers = new WeakMap<
  Arrangement,
  {
    id: string
    lock: FileLock
  }
>()

export function homeModelPreview(
  tabs: ReturnType<typeof createWorkspaceTabs>,
  opening: OpenProjectSession
) {
  const tab = selectedTab(tabs)
  const selected = tabs.selection.value
  if (
    !tab ||
    tab.scope === 'global' ||
    tab.opening !== opening ||
    !isHomePreview(tab) ||
    selected?.tabId !== tab.id
  )
    return

  const { arrangement, workspace } = selected
  const { fileLocks } = arrangement
  const current = () => {
    const active = selectedTab(tabs)
    return (
      !opening.signal.aborted &&
      active?.id === tab.id &&
      active.scope === 'project' &&
      active.opening === opening &&
      isHomePreview(active) &&
      tabs.selection.value?.arrangement === arrangement
    )
  }
  const viewer = () => {
    const owned = viewers.get(arrangement)
    if (!owned || fileLocks.get(opening, owned.id, modeling) !== owned.lock)
      return
    return leaves(arrangement.get()).find(
      (item) => item.id === owned.id && item.areaId === modeling
    )
  }
  const available = () => {
    if (
      !current() ||
      arrangement.arranging.value ||
      arrangement.wasRemoved(modeling)
    )
      return false
    const item = viewer()
    return !viewers.has(arrangement) || (!!item && !item.collapsed)
  }
  const path = () =>
    viewer() && viewers.get(arrangement)?.lock.view.editor.src.peek()

  function show(view: EditorAreaGroup) {
    if (!available()) return
    const layout = arrangement.get()
    const placed = leaves(layout)
    const chat = placed.find((item) => item.areaId === 'ttc' && !item.collapsed)
    if (!chat) return
    const existing = viewer()
    const item = existing ?? area(crypto.randomUUID(), 'file', modeling)
    fileLocks.lock(item, opening, view)
    const lock = fileLocks.get(opening, item.id, modeling)
    if (!lock || lock.view !== view) return
    viewers.set(arrangement, { id: item.id, lock })
    if (existing) return
    const hasViewer = placed.some((other) => other.areaId === modeling)
    const column = hasViewer
      ? item
      : homeModelColumn(
          item,
          (candidate) =>
            !arrangement.wasRemoved(candidate.areaId) &&
            !placed.some((other) => other.areaId === candidate.areaId)
        )
    // Give a temporary viewer its own split so closing it restores chat's full share.
    arrangement.set(
      hasViewer
        ? updateLayout(layout, chat.id, (node) =>
            insertArea(node, chat.id, item, 'right')
          )
        : insertArea(layout, chat.id, column, 'right'),
      {
        preserveNavigation:
          !hasViewer &&
          workspace === newProjectHome &&
          opening.project.peek().storage?.type === 'cloud',
      }
    )
  }

  function finish() {
    const active = selectedTab(tabs)
    const item = viewer()
    const src = path()
    if (!available() || !item || !src || !active || active.scope === 'global')
      return
    const layout = arrangement.get()
    const followsSelection =
      active.file ===
      toProjectRelativePath(opening.project.peek().contents.path, src)
    const duplicate = leaves(layout).some((other) => {
      if (other.id === item.id || other.areaId !== modeling || other.collapsed)
        return false
      const lock = fileLocks.get(opening, other.id, modeling)
      return lock ? lock.view.editor.src.peek() === src : followsSelection
    })
    if (!duplicate && !followsSelection) return
    viewers.delete(arrangement)
    if (duplicate) arrangement.set(removeArea(layout, item.id))
    else fileLocks.unlock(item.id)
  }

  function canRestore() {
    return (
      available() &&
      (!!viewer() ||
        (workspace === newProjectHome &&
          !leaves(arrangement.get()).some((item) => item.areaId === modeling)))
    )
  }

  return { current, available, show, finish, path, canRestore }
}
