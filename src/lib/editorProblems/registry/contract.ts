import type { Text } from '@codemirror/state'
import type { Diagnostic } from '@codemirror/lint'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { combineSources } from '@src/lib/editorProblems/diagnostics'
import { Facet } from 'plankton'

// The marker belongs to the importing document. The origin identifies the
// precise edit in another captured document, independent of its open state.
export type DiagnosticOrigin = {
  path: string
  doc: Text
  from: number
  to: number
}
export type FileDiagnostic = Diagnostic & { origin?: DiagnosticOrigin }

/** Read diagnostics for the selected presentation even when no Code surface exists. */
export type Source =
  | {
      kind: 'binary'
      read(group: EditorAreaGroup): readonly BinaryProblem[]
    }
  | {
      kind: 'language' | 'execution'
      read(group: EditorAreaGroup): readonly FileDiagnostic[]
    }
export type DiagnosticReader = ReturnType<typeof combineSources>
export const diagnosticSources = new Facet<Source, DiagnosticReader>(
  'editors.diagnostics',
  combineSources
)

export type Problem = Pick<
  FileDiagnostic,
  'from' | 'to' | 'message' | 'origin'
> & {
  severity: 'error' | 'warning' | 'info'
}

// Binary diagnostics describe a whole file. They never carry text offsets.
export type BinaryProblem = Pick<Problem, 'severity' | 'message'> & {
  path: string
}

export interface BinaryFixer {
  available?(opening: OpenProjectSession): boolean
  fix(opening: OpenProjectSession, problem: BinaryProblem): undefined | Error
}

export interface TextFixer {
  available?: (opening: OpenProjectSession, group: EditorAreaGroup) => boolean
  fix(request: {
    opening: OpenProjectSession
    group: EditorAreaGroup
    problems: readonly Problem[]
    signal: AbortSignal
  }): undefined | Error
}

/** An Area must accept at least one representation. Workspace handles placement. */
export type ProblemFixer = {
  priority: number
  actionLabel?: string
} & (
  | { text: TextFixer; binary?: BinaryFixer }
  | { binary: BinaryFixer; text?: TextFixer }
)
