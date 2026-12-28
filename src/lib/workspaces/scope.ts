import { globalScope } from '@src/lib/workspaces/registry/globalScope'
import { projectScope } from '@src/lib/projectSession/registry/projectScope'
import * as Schema from 'effect/Schema'
import { projectFilePathParts } from '@src/lib/pathUtils'

export const AreaScope = Schema.Literal('global', 'project', 'file')
export const WorkspaceScope = Schema.Literal(globalScope.id, projectScope.id)

export type WorkspaceScope = typeof WorkspaceScope.Type

export type ProjectRef =
  | { readonly kind: 'cloud'; readonly id: string; readonly versionId?: string }
  | {
      readonly kind: 'local'
      readonly path: string
      readonly versionId?: string
    }

export const ProjectFilePath = Schema.String.pipe(
  Schema.filter((path) => projectFilePathParts(path) !== undefined, {
    message: () => 'Expected a project-relative file path',
  })
)

/** File selection belongs to a project. An explicit project-only link skips entrypoint discovery. */
export type ProjectBinding = {
  readonly scope: 'project'
  readonly project: ProjectRef
} & (
  | { readonly file: string; readonly projectOnly?: never }
  | { readonly file?: never; readonly projectOnly?: boolean }
)

export type TabBinding = { readonly scope: 'global' } | ProjectBinding
