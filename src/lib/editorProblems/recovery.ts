import type { GroupDiagnostics } from '@src/lib/editorProblems/diagnostics'
import type {
  Problem,
  TextFixer,
} from '@src/lib/editorProblems/registry/contract'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
import type { Arrangement, LayoutLeaf } from '@src/lib/workspaces/layout'
import type {
  EditorAreaGroup,
  EditorsService,
} from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { loadOpeningEditor } from '@src/lib/editors/loadProjectEditor'
import { toProjectRelativePath } from '@src/lib/paths'
import { isErr } from '@src/lib/trap'
import { revealEditorArea } from '@src/lib/workspaces/automation'

type Context = {
  opening: OpenProjectSession
  editors: EditorsService
  group: EditorAreaGroup
  arrangement: Arrangement
  compact?: LayoutLeaf
}
export type Choice = {
  area: AreaContribution
  priority: number
  actionLabel?: string
  run(signal: AbortSignal): Promise<Error | undefined>
}

/** Bind each action to the presentation that reported the problem. */
export function recoveryChoices(
  context: Context,
  areas: readonly AreaContribution[],
  report: GroupDiagnostics
) {
  const { opening, editors, group, arrangement, compact } = context
  const choices: Choice[] = []
  if (!report.problems.length || arrangement.arranging.value) return choices
  const available = editors.areaState(group).value.available
  for (const area of areas) {
    if (area.scope === 'global' || !area.fixer) continue
    if (
      area.scope === 'file' &&
      (area.enabled?.() === false || !available.includes(area))
    )
      continue
    const { priority, actionLabel, text, binary } = area.fixer
    if (report.kind === 'binary') {
      if (!binary || binary.available?.(opening) === false) continue
      const problem = report.problems[0]
      choices.push({
        area,
        priority,
        actionLabel,
        async run(signal) {
          if (
            signal.aborted ||
            opening.signal.aborted ||
            group.editor.signal.aborted ||
            group.editor.src.peek() !== problem.path ||
            binary.available?.(opening) === false
          )
            return
          const error = reveal(context, area)
          if (error) return error
          return binary.fix(opening, problem)
        },
      })
    } else if (text && text.available?.(opening, group) !== false) {
      choices.push({
        area,
        priority,
        actionLabel,
        run: (signal) => fixText(context, area, text, report.problems, signal),
      })
    }
  }
  return choices.sort((a, b) => {
    if (a.area.id === compact?.areaId) return -1
    if (b.area.id === compact?.areaId) return 1
    return b.priority - a.priority
  })
}

async function fixText(
  context: Context,
  area: AreaContribution,
  fixer: TextFixer,
  problems: readonly Problem[],
  request: AbortSignal
) {
  const { opening, editors, group, arrangement, compact } = context
  const signal = AbortSignal.any([request, opening.signal, group.editor.signal])
  if (signal.aborted) return
  const origin = area.scope === 'file' && problems[0].origin
  let target = group
  let selected = problems
  if (origin) {
    const source = group.editor.state.doc
    const relative = toProjectRelativePath(
      opening.project.peek().contents.path,
      origin.path
    )
    const editor = await loadOpeningEditor(
      origin.path,
      editors,
      opening,
      () => opening.files.readBytes(relative),
      { signal, reuseExisting: true }
    )
    if (
      signal.aborted ||
      !group.editor.state.doc.eq(source) ||
      arrangement.arranging.peek()
    )
      return
    if (isErr(editor)) return editor
    if (!editor.state.doc.eq(origin.doc)) {
      return new Error(
        'The imported file changed. Run the model again to locate the problem.'
      )
    }
    const view =
      editors
        .areaGroupsForProject(opening)
        .find((item) => item.editor === editor) ??
      editors.createAreaGroup(editor, area.id)
    if (isErr(view)) return view
    if (
      !editors
        .areaState(view)
        .peek()
        .available.some((item) => item.id === area.id) ||
      fixer.available?.(opening, view) === false
    ) {
      return new Error('This Area cannot edit the imported file.')
    }
    target = view
    selected = problems.flatMap(({ origin: location, message, severity }) =>
      location?.path === origin.path
        ? [{ from: location.from, to: location.to, message, severity }]
        : []
    )
  }
  const error = reveal(context, area, origin ? target : undefined)
  if (error) return error
  return fixer.fix({
    group: target,
    opening,
    problems: selected,
    // Expanding a collapsed rail unmounts its button before the editor attaches.
    signal: compact?.collapsed ? target.editor.signal : signal,
  })
}

function reveal(
  { arrangement, opening, compact }: Context,
  area: AreaContribution,
  imported?: EditorAreaGroup
) {
  if (!imported && compact?.areaId === area.id) {
    arrangement.revealPlacement(compact.id)
    return
  }
  const pinned =
    imported ??
    (compact &&
      arrangement.fileLocks.get(opening, compact.id, compact.areaId)?.view)
  const result = revealEditorArea(
    arrangement,
    imported
      ? { ...area, fileFallback: { prefix: 'imported-error-', opening } }
      : area,
    opening,
    pinned
  )
  if (isErr(result)) return result
}
