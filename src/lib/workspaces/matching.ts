import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
import { posix } from '@chainner/node-path'
import * as Schema from 'effect/Schema'
import type { Workspace } from '@src/lib/workspaces/layout'
import { ProjectFilePath, type TabBinding } from '@src/lib/workspaces/scope'

export const WorkspaceFileRule = Schema.Union(
  Schema.Struct({
    kind: Schema.Literal('extension'),
    extension: Schema.String.pipe(Schema.pattern(/^\.[^.\/\\]+$/)),
  }),
  Schema.Struct({ kind: Schema.Literal('path'), path: ProjectFilePath }),
  Schema.Struct({
    kind: Schema.Literal('language'),
    id: Schema.NonEmptyTrimmedString,
  })
)

export interface WorkspaceMatchContext {
  readonly tab: TabBinding
  readonly languageId?: string
  readonly mediaType?: string
  readonly available?: readonly { id: string }[]
}

/** Plugin matchers use the active binding and classification, before any Areas mount. */
export interface WorkspaceCandidate {
  readonly workspace: Workspace
  readonly matches?: (context: WorkspaceMatchContext) => boolean
  readonly priority?: number
}

const globalOrder = [
  'home.dashboard',
  'design',
  'manufacture',
  'api',
  'account',
]

export function globalWorkspaceOptions(
  candidates: readonly WorkspaceCandidate[]
) {
  const rank = (workspace: Workspace) => {
    const index = globalOrder.indexOf(workspace.id)
    return index < 0 ? globalOrder.length : index
  }
  return candidates
    .map(({ workspace }) => workspace)
    .sort((a, b) => rank(a) - rank(b))
}

export function matchesWorkspace(
  candidate: WorkspaceCandidate,
  context: WorkspaceMatchContext
) {
  const { workspace, matches } = candidate
  const { tab, languageId } = context
  if (workspace.defaultScope !== tab.scope) return false
  if (workspace.fileRules) {
    if (tab.scope !== 'file') return false
    const path = tab.file.path
    if (
      !workspace.fileRules.some((rule) => {
        switch (rule.kind) {
          case 'extension':
            return (
              posix.extname(path).toLowerCase() === rule.extension.toLowerCase()
            )
          case 'path':
            return path === rule.path
          case 'language':
            return languageId === rule.id
        }
      })
    )
      return false
  }
  return matches?.(context) ?? true
}

/** Keep a compatible choice before considering a default by priority. */
export function workspaceChoices(
  candidates: readonly WorkspaceCandidate[],
  context: WorkspaceMatchContext,
  preferredId?: string,
  retained?: Workspace
) {
  const options: Workspace[] = []
  let preferred: Workspace | undefined
  let best: WorkspaceCandidate | undefined
  for (const candidate of candidates) {
    if (!matchesWorkspace(candidate, context)) continue
    options.push(candidate.workspace)
    if (candidate.workspace.id === preferredId)
      preferred ??= candidate.workspace
    const priority =
      candidate.priority ?? (candidate.workspace.fileRules ? 1 : 0)
    const bestPriority = best?.priority ?? (best?.workspace.fileRules ? 1 : 0)
    if (!best || priority > bestPriority) best = candidate
  }
  // An edited rule governs new openings. A Tab already using the old
  // definition on this file keeps it until the user chooses another layout.
  if (
    !preferred &&
    retained &&
    (!preferredId || retained.id === preferredId) &&
    !options.some((option) => option.id === retained.id) &&
    matchesWorkspace({ workspace: retained }, context)
  ) {
    options.push(retained)
    preferred = retained
  }
  return { workspace: preferred ?? best?.workspace, options }
}

export function resolveWorkspace(
  candidates: readonly WorkspaceCandidate[],
  context: WorkspaceMatchContext,
  preferredId?: string
) {
  return workspaceChoices(candidates, context, preferredId).workspace
}

const scopeOrder = { file: 0, project: 1, global: 2 }

export function workspaceAreas(
  areas: readonly AreaContribution[],
  workspaceId?: string
) {
  return workspaceId === 'home.preview'
    ? areas.filter((area) =>
        [
          'ttc',
          'zookeeper.recent',
          'kcl.modeling',
          'cad',
          'manufacturing',
          'interface',
          'docs',
        ].includes(area.id)
      )
    : areas
}

export function areaChoices(
  areas: readonly AreaContribution[],
  scope: TabBinding['scope'],
  available: readonly { id: string }[],
  workspaceId?: string
) {
  const disabled = new Set(
    areas
      .filter((a) => a.scope === 'file' && a.enabled && !a.enabled())
      .map((a) => a.id)
  )
  const compatible = areas
    .filter(
      (a) =>
        a.scope === 'global' ||
        (scope !== 'global' &&
          (a.scope === 'project' ||
            (!disabled.has(a.id) &&
              available.some((item) => item.id === a.id))))
    )
    .sort((a, b) => scopeOrder[a.scope] - scopeOrder[b.scope])
  // A saved layout can contain a starter even after its live counterpart becomes available.
  // Filter the picker only; the existing placement must still be able to render.
  const choices = compatible.filter((area) => {
    if (area.scope !== 'global') return true
    if (area.availableIn && (!workspaceId || !area.availableIn(workspaceId)))
      return false
    return (
      !area.fallbackFor ||
      !compatible.some((other) => other.id === area.fallbackFor)
    )
  })
  return { compatible, choices, disabled }
}
