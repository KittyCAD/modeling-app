import type { Text } from '@codemirror/state'
import type { Diagnostic } from '@codemirror/lint'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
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
export const diagnosticSources = new Facet<Source, readonly Source[]>(
  'editors.diagnostics',
  (sources) => sources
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

/** Workspace reveals the Area before handing it the current document's problems. */
export interface ProblemFixer {
  priority: number
  actionLabel?: string
  binary?: {
    available(opening: OpenProjectSession): boolean
    fix(opening: OpenProjectSession, problem: BinaryProblem): undefined | Error
  }
  available?: (opening: OpenProjectSession, group: EditorAreaGroup) => boolean
  fix(request: {
    opening: OpenProjectSession
    group: EditorAreaGroup
    problems: readonly Problem[]
    signal: AbortSignal
  }): undefined | Error
}
