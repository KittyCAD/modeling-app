import * as Schema from 'effect/Schema'
import { webSafePathSplit } from '@src/lib/pathUtils'

export const Scope = Schema.Literal('global', 'project', 'file')

export const ProjectRef = Schema.Union(
  Schema.Struct({ kind: Schema.Literal('cloud'), id: Schema.NonEmptyString }),
  Schema.Struct({ kind: Schema.Literal('local'), path: Schema.NonEmptyString })
)

export const ProjectFilePath = Schema.NonEmptyString.pipe(
  Schema.filter(
    (path) =>
      !/[:\\]/.test(path) &&
      !path.includes('\0') &&
      webSafePathSplit(path).every(
        (part) => part !== '' && part !== '.' && part !== '..'
      ),
    { message: () => 'Expected a project-relative file path' }
  )
)

export type TabBinding =
  | { readonly scope: 'global' }
  | { readonly scope: 'project'; readonly project: typeof ProjectRef.Type }
  | {
      readonly scope: 'file'
      readonly file: {
        readonly project: typeof ProjectRef.Type
        readonly path: string
      }
    }
