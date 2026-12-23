import { statusSchema } from '@src/lib/workspaces/status'
import * as Schema from 'effect/Schema'
import {
  layoutSchema,
  validLayout,
  type Workspace,
} from '@src/lib/workspaces/layout'
import { WorkspaceFileRule } from '@src/lib/workspaces/matching'
import { WorkspaceScope } from '@src/lib/workspaces/scope'

const definition = Schema.Struct({
  id: Schema.NonEmptyTrimmedString,
  label: Schema.NonEmptyTrimmedString,
  defaultScope: WorkspaceScope,
  scopes: Schema.optional(Schema.Array(WorkspaceScope)),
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
        !validLayout(item.layout)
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
        w.id !== item.id &&
        w.label.normalize().toLowerCase() ===
          item.label.normalize().toLowerCase()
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

export type WorkspaceManagement = {
  options: readonly Workspace[]
  select: (
    id: string,
    areaId?: string,
    onCommit?: () => void
  ) => void | Promise<void>
  projectProblem?: string
  share?: (item: Workspace) => Promise<string | Error | undefined>
}
