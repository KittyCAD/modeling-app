import { computed, type ReadonlySignal } from '@preact/signals-core'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import type {
  BinaryProblem,
  FileDiagnostic,
  Problem,
  Source,
} from '@src/lib/editorProblems/registry/contract'

const order = { error: 0, warning: 1, info: 2, hint: 3 }
export type GroupDiagnostics =
  | { kind: 'binary'; problems: readonly BinaryProblem[] }
  | {
      kind: 'text'
      diagnostics: readonly FileDiagnostic[]
      problems: readonly Problem[]
    }

/** Each installed set of sources shares one lazy result per presentation.
 * Replacing a provider invalidates the lookup for every consumer together. */
export function combineSources(sources: readonly Source[]) {
  const groups = new WeakMap<
    EditorAreaGroup,
    ReadonlySignal<GroupDiagnostics>
  >()
  return (group: EditorAreaGroup) => {
    let report = groups.get(group)
    if (!report) {
      report = computed(() => readGroup(group, sources))
      groups.set(group, report)
    }
    return report.value
  }
}

function readGroup(
  group: EditorAreaGroup,
  sources: readonly Source[]
): GroupDiagnostics {
  if (group.editor.binary) {
    const problems = sources.flatMap((source) =>
      source.kind === 'binary' ? source.read(group) : []
    )
    return {
      kind: 'binary',
      problems: problems.sort((a, b) => order[a.severity] - order[b.severity]),
    }
  }
  const read = (kind: 'execution' | 'language') =>
    sources.flatMap((source) =>
      source.kind === kind ? source.read(group) : []
    )
  const diagnostics = mergeDiagnostics(
    read('execution'),
    read('language'),
    group.editor.contents.value.length
  ).sort((a, b) => order[a.severity] - order[b.severity] || a.from - b.from)
  return {
    kind: 'text',
    diagnostics,
    problems: diagnostics.filter(
      (item): item is Problem => item.severity !== 'hint'
    ),
  }
}

// Execution errors carry the backtrace and supersede shorter language errors at the same offset.
function mergeDiagnostics(
  execution: readonly FileDiagnostic[],
  language: readonly FileDiagnostic[],
  length: number
) {
  const failures = new Set(
    execution
      .filter((item) => item.severity === 'error')
      .map((item) => item.from)
  )
  const seen = new Set<string>()
  return [
    ...execution,
    ...language.filter(
      (item) => item.severity !== 'error' || !failures.has(item.from)
    ),
  ].filter((item) => {
    if (item.from < 0 || item.to < item.from || item.to > length) return false
    const key = JSON.stringify([
      item.severity,
      item.from,
      item.to,
      item.message,
      item.origin?.path,
      item.origin?.from,
      item.origin?.to,
    ])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
