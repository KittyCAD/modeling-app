import type { ReadonlySignal } from '@preact/signals-core'
import type { Companion } from '@src/lib/workspaces/registry/companions'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
import { statusSchema } from '@src/lib/workspaces/status'
import { signal } from '@preact/signals-core'
import * as Schema from 'effect/Schema'
import {
  layoutSchema,
  validLayout,
  type Arrangement,
  type Workspace,
} from '@src/lib/workspaces/layout'
import { WorkspaceFileRule } from '@src/lib/workspaces/matching'
import { Scope } from '@src/lib/workspaces/scope'

const definition = Schema.Struct({
  id: Schema.NonEmptyTrimmedString,
  label: Schema.NonEmptyTrimmedString,
  defaultScope: Scope,
  fileRules: Schema.optional(Schema.Array(WorkspaceFileRule)),
  layout: layoutSchema,
  statusBar: Schema.optional(statusSchema),
  defaultVersion: Schema.Int,
})
const personalDefinitions = Schema.Array(definition).pipe(
  Schema.filter((items) => {
    const ids = new Set<string>()
    const names = new Set<string>()
    for (const item of items) {
      const name = item.label.toLowerCase()
      if (
        ids.has(item.id) ||
        names.has(name) ||
        !item.id.startsWith('user.' + item.defaultScope + '.') ||
        !validLayout(item.layout, item.defaultScope)
      )
        return false
      ids.add(item.id)
      names.add(name)
    }
    return true
  })
)

export const isWorkspaceLibrary = Schema.is(personalDefinitions)
const decode = Schema.decodeUnknownOption(Schema.parseJson(personalDefinitions))
export function readWorkspaces(raw: unknown) {
  const result = decode(raw)
  return result._tag === 'Some' ? result.value : undefined
}

/** Personal names are unique across the library. Presets reserve names in their own scope. */
export function saveWorkspace(
  definitions: readonly Workspace[],
  item: Workspace,
  presets: readonly Workspace[]
) {
  if (
    !item.label ||
    [
      ...definitions,
      ...presets.filter((p) => p.defaultScope === item.defaultScope),
    ].some(
      (w) =>
        w.id !== item.id && w.label.toLowerCase() === item.label.toLowerCase()
    )
  )
    return new Error('Enter a unique Workspace name.')
  const next = definitions.some((w) => w.id === item.id)
    ? definitions.map((w) => (w.id === item.id ? item : w))
    : [...definitions, item]
  return isWorkspaceLibrary(next)
    ? next
    : new Error('Check the Workspace name and file matching rule.')
}
const document = Schema.Struct({
  version: Schema.Literal(1),

  definitions: Schema.Array(definition),
})
const key = 'zds.workspaceLibrary'
type StorageAccess = Pick<Storage, 'getItem' | 'setItem'>
export type WorkspaceManagement = {
  options: readonly Workspace[]
  select: (id: string) => void | Promise<void>
  projectProblem?: string
  share?: (item: Workspace) => Promise<string | Error | undefined>
}
export type WorkspaceLibrary = ReturnType<typeof createWorkspaceLibrary>

/** Definitions are shared. Each Tab keeps its own history and live Layout. */
export function createWorkspaceLibrary(
  storage?: StorageAccess,
  companions: ReadonlySignal<readonly Companion[]> = signal([]),
  areas: ReadonlySignal<readonly AreaContribution[]> = signal([]),
  saveSettings?: (value: readonly Workspace[]) => boolean
) {
  const definitions = signal<readonly Workspace[]>([])
  const management = signal<WorkspaceManagement>()
  const active = signal<Arrangement>()
  const problem = signal<string>()
  let protectedDocument = false
  try {
    storage ??= window.localStorage
    const raw = storage?.getItem(key)
    if (raw != null) {
      const parsed = Schema.decodeUnknownSync(document)(JSON.parse(raw))
      const ids = new Set<string>()
      for (const item of parsed.definitions) {
        if (
          ids.has(item.id) ||
          !item.id.startsWith('user.' + item.defaultScope + '.') ||
          !validLayout(item.layout, item.defaultScope)
        ) {
          protectedDocument = true
          break
        }
        ids.add(item.id)
      }
      if (!protectedDocument) {
        definitions.value = parsed.definitions
      }
    }
  } catch {
    protectedDocument = true
  }
  if (protectedDocument)
    problem.value =
      'The Workspace library could not be read. Changes will stay in this session.'
  function persist() {
    if (saveSettings?.(definitions.peek())) return
    if (protectedDocument) return
    try {
      if (!storage) {
        problem.value =
          'Storage unavailable. Changes will stay in this session.'
        return
      }
      storage.setItem(
        key,
        JSON.stringify({
          version: 1,
          definitions: definitions.peek(),
        })
      )
      problem.value = undefined
    } catch {
      problem.value =
        'Could not save the Workspace library. Changes will stay in this session.'
    }
  }
  function save(item: Workspace) {
    const decoded = Schema.decodeUnknownOption(definition)(item)
    if (
      decoded._tag === 'None' ||
      !validLayout(item.layout, item.defaultScope) ||
      !item.id.startsWith('user.' + item.defaultScope + '.')
    )
      return new Error('Check the Workspace name and file matching rule.')
    const current = definitions.peek()
    if (
      current.some(
        (w) =>
          w.id !== item.id && w.label.toLowerCase() === item.label.toLowerCase()
      )
    )
      return new Error('Choose a different Workspace name.')
    definitions.value = current.some((w) => w.id === item.id)
      ? current.map((w) => (w.id === item.id ? decoded.value : w))
      : [...current, decoded.value]
    persist()
  }
  return {
    definitions,
    companions,
    areas,
    active,
    management,
    problem,
    save,
    remove(id: string) {
      definitions.value = definitions.peek().filter((w) => w.id !== id)
      persist()
    },
  }
}
