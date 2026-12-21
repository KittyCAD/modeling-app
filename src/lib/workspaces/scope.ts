import * as Schema from 'effect/Schema'
import { projectFilePathParts } from '@src/lib/pathUtils'

export const Scope = Schema.Literal('global', 'project', 'file')

export type Scope = typeof Scope.Type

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

export type TabBinding =
  | { readonly scope: 'global' }
  | {
      readonly scope: 'project'
      readonly project: ProjectRef
      readonly projectOnly?: boolean
    }
  | {
      readonly scope: 'file'
      readonly file: {
        readonly project: ProjectRef
        readonly path: string
      }
    }
