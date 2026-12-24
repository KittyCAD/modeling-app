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
  'home.library',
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

export function supportsScope(
  workspace: Workspace,
  scope: TabBinding['scope']
) {
  return workspace.defaultScope === scope || !!workspace.scopes?.includes(scope)
}

export function matchesWorkspace(
  candidate: WorkspaceCandidate,
  context: WorkspaceMatchContext
) {
  const { workspace, matches } = candidate
  const { tab, languageId } = context
  if (!supportsScope(workspace, tab.scope)) return false
  if (workspace.fileRules?.length) {
    if (tab.scope !== 'project' || !tab.file) return false
    const path = tab.file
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
  retained?: Workspace,
  keepLockedLayout = false
) {
  const options: Workspace[] = []
  let preferred: Workspace | undefined
  let best: WorkspaceCandidate | undefined
  for (const candidate of candidates) {
    const locked =
      keepLockedLayout &&
      candidate.workspace.id === preferredId &&
      context.tab.scope === 'project' &&
      !!context.tab.file &&
      supportsScope(candidate.workspace, 'project')
    if (!locked && !matchesWorkspace(candidate, context)) continue
    options.push(candidate.workspace)
    if (candidate.workspace.id === preferredId)
      preferred ??= candidate.workspace
    const priority =
      candidate.priority ?? (candidate.workspace.fileRules ? 1 : 0)
    const bestPriority = best?.priority ?? (best?.workspace.fileRules ? 1 : 0)
    // Additional scopes are opt-in destinations, never the default for a bare link.
    if (candidate.workspace.defaultScope !== context.tab.scope) continue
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
    const names = new Set(options.map((item) => item.label.normalize()))
    let label = retained.label
    for (let n = 1; names.has(label.normalize()); n++) {
      const prefix = n === 1 ? 'This tab' : `This tab (${n})`
      label = `${prefix} · ${retained.label}`
    }
    options.push(label === retained.label ? retained : { ...retained, label })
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
  workspace?: Pick<Workspace, 'id' | 'areas'>
) {
  const allowed = workspace?.areas
  return allowed
    ? areas.filter((area) => Object.hasOwn(allowed, area.id))
    : areas
}

export function areaChoices(
  areas: readonly AreaContribution[],
  scope: TabBinding['scope'],
  available: readonly { id: string }[]
) {
  const disabled = new Set(
    areas
      .filter((a) => a.scope === 'file' && a.enabled && !a.enabled())
      .map((a) => a.id)
  )
  const choices = areas
    .filter((a) => {
      if (a.scope === 'global') return true
      if (a.scope === 'project') return scope !== 'global' || !!a.Unbound
      return (
        !disabled.has(a.id) &&
        (!!a.Unbound ||
          (scope !== 'global' && available.some((item) => item.id === a.id)))
      )
    })
    .sort((a, b) => scopeOrder[a.scope] - scopeOrder[b.scope])
  return { choices, disabled }
}
