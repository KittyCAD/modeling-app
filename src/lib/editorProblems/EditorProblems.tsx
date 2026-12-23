import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
import type { ComponentProps } from 'react'
import { loadOpeningEditor } from '@src/lib/editors/loadProjectEditor'
import { toProjectRelativePath } from '@src/lib/paths'
import type { ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { ProblemButton } from '@src/lib/editorProblems/ProblemButton'
import type {
  Problem,
  Source,
  ProblemFixer,
} from '@src/lib/editorProblems/registry/contract'
import { mergeDiagnostics } from '@src/lib/editors/diagnostics'
import type { EditorsService } from '@src/lib/editors/registry/contract'
import { trap, reportRejection } from '@src/lib/trap'
import { AddAreaMenu } from '@src/lib/workspaces/AddAreaMenu'
import type { LayoutLeaf } from '@src/lib/workspaces/layout'
import { workspaceAreas } from '@src/lib/workspaces/matching'
import { revealEditorArea } from '@src/lib/workspaces/useAreaReveal'
import type { StatusContext } from '@src/lib/workspaces/WorkspaceStatus'
import { useLayoutEffect, useRef, useState } from 'react'

const severityOrder = { error: 0, warning: 1, info: 2 }

export function EditorProblems({
  workspace,
  editors,
  reports,
  compact,
}: {
  compact?: LayoutLeaf
  workspace?: Pick<
    StatusContext,
    'areas' | 'arrangement' | 'active' | 'opening'
  >
  editors: EditorsService | undefined
  reports: ReadonlySignal<readonly Source[]>
}) {
  useSignals()

  const group = workspace?.active
  const opening = workspace?.opening
  const pending = useRef<AbortController | undefined>(undefined)
  useLayoutEffect(() => () => pending.current?.abort(), [group, opening])
  if (
    !workspace ||
    !opening ||
    !editors ||
    !group ||
    editors.openingFor(group.editor) !== opening
  )
    return null
  const { arrangement } = workspace
  const areas = workspaceAreas(workspace.areas, arrangement.definition)
  const root = opening.project.value.contents.path
  const label =
    compact && areas.find((area) => area.id === compact.areaId)?.label
  const arranging = arrangement.arranging.value
  const sources = reports.value
  if (group.editor.binary) {
    const problems = sources
      .flatMap((source) => (source.kind === 'binary' ? source.read(group) : []))
      .sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity])
    const problem = problems[0]
    if (compact && !problems.length) return null
    const fixers = areas
      .flatMap((area) =>
        area.scope === 'project' && area.fixer?.binary?.available(opening)
          ? [{ area, fixer: area.fixer }]
          : []
      )
      .sort(byPriority)
    return (
      <ProblemControl
        owner={group.id}
        problems={problems}
        root={root}
        label={label}
        compact={compact}
        fixers={fixers}
        arranging={arranging}
        onFix={({ area, fixer }) => {
          if (
            opening.signal.aborted ||
            !problem ||
            group.editor.signal.aborted ||
            group.editor.src.peek() !== problem.path ||
            !fixer.binary?.available(opening)
          )
            return
          if (trap(revealEditorArea(arrangement, area, opening))) return
          const error = fixer.binary.fix(opening, problem)
          if (error) trap(error)
        }}
      />
    )
  }
  const read = (kind: 'language' | 'execution') =>
    sources.flatMap((source) =>
      source.kind === kind ? source.read(group) : []
    )
  const problems = mergeDiagnostics(
    read('execution'),
    read('language'),
    group.editor.contents.value.length
  )
    .filter((item): item is Problem => item.severity !== 'hint')
    .sort(
      (a, b) =>
        severityOrder[a.severity] - severityOrder[b.severity] || a.from - b.from
    )
  if (compact && !problems.length) return null
  const available = editors.areaState(group).value.available
  const fixers = areas
    .flatMap((area) => {
      if (area.scope === 'global' || !area.fixer) return []
      if (
        area.scope === 'file' &&
        (area.enabled?.() === false || !available.includes(area))
      )
        return []
      if (area.fixer.available && !area.fixer.available(opening, group))
        return []
      return [{ area, fixer: area.fixer }]
    })
    .sort(byPriority)
  const fix = async ({ area, fixer }: Choice) => {
    if (opening.signal.aborted || group.editor.signal.aborted) return
    pending.current?.abort()
    const request = new AbortController()
    pending.current = request
    const signal = AbortSignal.any([
      request.signal,
      opening.signal,
      group.editor.signal,
    ])
    const origin = area.scope === 'file' && problems[0].origin
    let target = group
    let selected = problems
    let pinned =
      compact &&
      arrangement.fileLocks.get(opening, compact.id, compact.areaId)?.view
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
      if (trap(editor)) return
      if (!editor.state.doc.eq(origin.doc)) {
        trap(
          new Error(
            'The imported file changed. Run the model again to locate the problem.'
          )
        )
        return
      }
      const view =
        editors
          .areaGroupsForProject(opening)
          .find((item) => item.editor === editor) ??
        editors.createAreaGroup(editor, area.id)
      if (trap(view)) return
      if (
        !editors
          .areaState(view)
          .peek()
          .available.some((item) => item.id === area.id) ||
        fixer.available?.(opening, view) === false
      ) {
        trap(new Error('This Area cannot edit the imported file.'))
        return
      }
      target = view
      pinned = view
      selected = problems.flatMap(({ origin: location, message, severity }) =>
        location?.path === origin.path
          ? [{ from: location.from, to: location.to, message, severity }]
          : []
      )
    }
    if (!origin && compact && area.id === compact.areaId) {
      arrangement.revealPlacement(compact.id)
    } else if (trap(revealEditorArea(arrangement, area, opening, pinned)))
      return
    const error = fixer.fix({
      group: target,
      opening,
      problems: selected,
      // Expanding a collapsed rail unmounts its button before the editor attaches.
      signal: compact?.collapsed ? target.editor.signal : signal,
    })
    if (error) trap(error)
  }
  return (
    <ProblemControl
      problems={problems}
      owner={group.id}
      doc={group.editor.state.doc}
      root={root}
      label={label}
      compact={compact}
      fixers={fixers}
      arranging={arranging}
      onFix={(choice) => void fix(choice).catch(reportRejection)}
    />
  )
}

type Choice = { area: AreaContribution; fixer: ProblemFixer }
function byPriority(a: Choice, b: Choice) {
  return b.fixer.priority - a.fixer.priority
}

function ProblemControl({
  owner,
  compact,
  fixers,
  arranging,
  onFix,
  ...button
}: Pick<
  ComponentProps<typeof ProblemButton>,
  'problems' | 'doc' | 'root' | 'label'
> & {
  compact?: LayoutLeaf
  owner?: symbol
  fixers: Choice[]
  arranging: boolean
  onFix: (choice: Choice) => void
}) {
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => setOpen(false), [owner])
  const trigger = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    if (open) search.current?.focus({ preventScroll: true })
  }, [open])
  const first =
    fixers.find(({ area }) => area.id === compact?.areaId) ?? fixers[0]
  const enabled = !!button.problems.length && !!first && !arranging
  if (open && !enabled) setOpen(false)
  const fix = (choice: Choice) => {
    setOpen(false)
    if (enabled) onFix(choice)
  }
  return (
    <>
      <ProblemButton
        {...button}
        trigger={trigger}
        action={
          enabled
            ? (first.fixer.actionLabel ?? 'Fix in ' + first.area.label)
            : undefined
        }
        fix={() => fix(first)}
        picker={compact ? undefined : { open, show: () => setOpen(true) }}
      />
      {open && enabled && (
        <AddAreaMenu
          label="Fix in"
          areas={fixers.map(({ area, fixer }) =>
            fixer.actionLabel ? { ...area, label: fixer.actionLabel } : area
          )}
          search={search}
          trigger={trigger}
          close={() => setOpen(false)}
          onAdd={(area) => {
            const choice = fixers.find((item) => item.area.id === area.id)
            if (choice) fix(choice)
          }}
        />
      )}
    </>
  )
}
