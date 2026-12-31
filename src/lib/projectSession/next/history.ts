import { computed, signal, type ReadonlySignal } from '@preact/signals-core'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { observeService } from '@src/registry/inputs'
import { service } from 'plankton'

export type HistoryDirection = 'undo' | 'redo'

/** A history entry delegates to the resource that owns the change. */
export interface ProjectHistoryTarget {
  undo: () => boolean | Promise<boolean>
  redo: () => boolean | Promise<boolean>
  signal?: AbortSignal
}

/** Orders edits for one project opening while editors and services retain their own history. */
export function createProjectHistory(
  signalForOpening: AbortSignal,
  preview?: ReadonlySignal<boolean>
) {
  type Entry = {
    order: number
    target: ProjectHistoryTarget
    members?: Set<ProjectHistoryTarget>
  }
  let collecting: Set<ProjectHistoryTarget> | undefined
  const includes = (entry: Entry, target: ProjectHistoryTarget) =>
    entry.target === target || !!entry.members?.has(target)
  const stacks = signal<{ undo: Entry[]; redo: Entry[] }>({
    undo: [],
    redo: [],
  })
  const busy = signal(false)
  let replaying: Entry | undefined
  let activeMember: ProjectHistoryTarget | undefined
  let revision = 0
  const available = (entry: Entry) => !entry.target.signal?.aborted
  const other = (direction: HistoryDirection) =>
    direction === 'undo' ? 'redo' : 'undo'
  const can = (direction: HistoryDirection) =>
    computed(
      () =>
        !preview?.value &&
        !busy.value &&
        stacks.value[direction].some(available)
    )
  const record = (
    target: ProjectHistoryTarget,
    discarded = 0,
    members?: Set<ProjectHistoryTarget>,
    position?: number
  ) => {
    if (signalForOpening.aborted || target.signal?.aborted) return
    revision += 1
    let undo = stacks.peek().undo
    if (discarded > 0) {
      undo = undo.filter((entry) => {
        if (!includes(entry, target) || discarded === 0) return true
        if (entry.members?.delete(target)) {
          discarded -= 1
          return true
        }
        discarded -= 1
        return false
      })
    }
    if (collecting) {
      collecting.add(target)
      stacks.value = { undo, redo: [] }
      return
    }
    const entry = { target, members, order: position ?? revision }
    // A streamed edit may finish recording after the user's next keystroke.
    const index =
      position === undefined
        ? -1
        : undo.findIndex((other) => other.order > position)
    stacks.value = {
      undo:
        index < 0
          ? [...undo, entry]
          : [...undo.slice(0, index), entry, ...undo.slice(index)],
      redo: [],
    }
  }
  const move = (entry: Entry, direction: HistoryDirection, retain: boolean) => {
    const current = stacks.peek()
    if (!current[direction].includes(entry)) return
    const destination = other(direction)
    stacks.value = {
      ...current,
      [direction]: current[direction].filter(
        (candidate) => candidate !== entry
      ),
      [destination]: retain
        ? [...current[destination], entry]
        : current[destination],
    }
  }
  const run = async (
    direction: HistoryDirection,
    document?: ProjectHistoryTarget
  ) => {
    if (preview?.peek() || busy.peek() || signalForOpening.aborted) return false
    const entry = stacks
      .peek()
      [direction].findLast(
        (item) => available(item) && (!document || includes(item, document))
      )
    // A local command cannot skip a compound change or replay one member alone.
    if (!entry || (document && entry.members)) return false
    const startRevision = revision
    replaying = entry
    busy.value = true
    try {
      if (!(await entry.target[direction]())) return false
      if (!signalForOpening.aborted)
        move(entry, direction, revision === startRevision)
      return true
    } finally {
      replaying = undefined
      busy.value = false
    }
  }
  signalForOpening.addEventListener(
    'abort',
    () => {
      stacks.value = { undo: [], redo: [] }
    },
    { once: true }
  )
  return {
    canUndo: can('undo'),
    canRedo: can('redo'),
    record: (target: ProjectHistoryTarget, discarded = 0) =>
      record(target, discarded),
    position: () => revision,
    /** Index the document steps made during commit as a single project action. */
    recordGroup(
      target: ProjectHistoryTarget,
      commit: () => void,
      position?: number
    ) {
      if (signalForOpening.aborted || target.signal?.aborted) return
      const members = new Set<ProjectHistoryTarget>()
      collecting = members
      try {
        commit()
      } finally {
        collecting = undefined
      }
      record(target, 0, members, position)
    },
    /** Move a live document's own undo cursor only after the whole file batch succeeds. */
    replayMember(
      document: Record<HistoryDirection, () => boolean>,
      direction: HistoryDirection
    ) {
      if (!replaying?.members?.has(document)) return
      activeMember = document
      try {
        document[direction]()
      } finally {
        activeMember = undefined
      }
    },
    canReplay(direction: HistoryDirection, document: ProjectHistoryTarget) {
      const next = stacks
        .peek()
        [direction].findLast(
          (item) => available(item) && includes(item, document)
        )
      return (
        activeMember === document ||
        (!busy.peek() && !!next && !next.members) ||
        replaying?.target === document
      )
    },
    run,
    shouldIsolate: (target: ProjectHistoryTarget) => {
      const { undo, redo } = stacks.peek()
      return (
        busy.peek() ||
        redo.length > 0 ||
        undo.findLast(available)?.target !== target
      )
    },
    /** Keep the positions of a removed file's manual steps. Its Editor will
     * close, so earlier changes cannot retain the live document or its views. */
    suspend(document: ProjectHistoryTarget) {
      const placeholder: ProjectHistoryTarget = {
        undo: () => false,
        redo: () => false,
      }
      function replace(from: ProjectHistoryTarget, to: ProjectHistoryTarget) {
        const { undo, redo } = stacks.peek()
        for (const entry of [...undo, ...redo]) {
          if (entry.target === from) entry.target = to
          if (entry.members?.delete(from)) entry.members.add(to)
        }
      }
      replace(document, placeholder)
      return (replacement: ProjectHistoryTarget) =>
        replace(placeholder, replacement)
    },
    forget: (target: ProjectHistoryTarget) => {
      const current = stacks.peek()
      for (const entry of [...current.undo, ...current.redo])
        entry.members?.delete(target)
      stacks.value = {
        undo: current.undo.filter((entry) => entry.target !== target),
        redo: current.redo.filter((entry) => entry.target !== target),
      }
    },
    /** Keep the index in sync if a caller uses an editor's local undo directly. */
    replayed: (direction: HistoryDirection, target: ProjectHistoryTarget) => {
      if (
        (replaying && includes(replaying, target)) ||
        signalForOpening.aborted
      )
        return
      const entry = stacks
        .peek()
        [direction].findLast((candidate) => candidate.target === target)
      if (entry) {
        revision += 1
        move(entry, direction, true)
      }
    },
  }
}

export type ProjectHistory = ReturnType<typeof createProjectHistory>
export const projectHistoryService = service<{
  forSession: (opening: OpenProjectSession) => ProjectHistory
}>('project-history')

export const projectHistoryObservation = observeService(projectHistoryService)
