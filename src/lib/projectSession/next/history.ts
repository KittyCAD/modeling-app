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
  type Entry = { target: ProjectHistoryTarget }
  const stacks = signal<{ undo: Entry[]; redo: Entry[] }>({
    undo: [],
    redo: [],
  })
  const busy = signal(false)
  let replaying: ProjectHistoryTarget | undefined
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
  const record = (target: ProjectHistoryTarget, discarded = 0) => {
    if (signalForOpening.aborted || target.signal?.aborted) return
    revision += 1
    let undo = stacks.peek().undo
    if (discarded > 0) {
      undo = undo.filter((entry) => {
        if (entry.target !== target || discarded === 0) return true
        discarded -= 1
        return false
      })
    }
    stacks.value = { undo: [...undo, { target }], redo: [] }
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
        (item) => available(item) && (!document || item.target === document)
      )
    if (!entry) return false
    const startRevision = revision
    replaying = entry.target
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
    record,
    run,
    shouldIsolate: (target: ProjectHistoryTarget) => {
      const { undo, redo } = stacks.peek()
      return (
        busy.peek() ||
        redo.length > 0 ||
        undo.findLast(available)?.target !== target
      )
    },
    forget: (target: ProjectHistoryTarget) => {
      const current = stacks.peek()
      stacks.value = {
        undo: current.undo.filter((entry) => entry.target !== target),
        redo: current.redo.filter((entry) => entry.target !== target),
      }
    },
    /** Keep the index in sync if a caller uses an editor's local undo directly. */
    replayed: (direction: HistoryDirection, target: ProjectHistoryTarget) => {
      if (replaying === target || signalForOpening.aborted) return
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
