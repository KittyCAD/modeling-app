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
}

/** Plugin matchers use the active binding and classification, before any Areas mount. */
export interface WorkspaceCandidate {
  readonly workspace: Workspace
  readonly matches?: (context: WorkspaceMatchContext) => boolean
  readonly priority?: number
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
export function resolveWorkspace(
  candidates: readonly WorkspaceCandidate[],
  context: WorkspaceMatchContext,
  preferredId?: string
): Workspace | undefined {
  let best: WorkspaceCandidate | undefined
  for (const candidate of candidates) {
    if (!matchesWorkspace(candidate, context)) continue
    if (candidate.workspace.id === preferredId) return candidate.workspace
    const priority =
      candidate.priority ?? (candidate.workspace.fileRules ? 1 : 0)
    const bestPriority = best?.priority ?? (best?.workspace.fileRules ? 1 : 0)
    if (!best || priority > bestPriority) best = candidate
  }
  return best?.workspace
}
