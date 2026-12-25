import type { ComponentProps } from 'react'
import type { ReadonlySignal } from '@preact/signals-core'
import type { DiagnosticReader } from '@src/lib/editorProblems/registry/contract'
import { recoveryChoices, type Choice } from '@src/lib/editorProblems/recovery'
import { useSignals } from '@preact/signals-react/runtime'
import { ProblemButton } from '@src/lib/editorProblems/ProblemButton'
import type { EditorsService } from '@src/lib/editors/registry/contract'
import { trap, reportRejection } from '@src/lib/trap'
import { AddAreaMenu } from '@src/lib/workspaces/AddAreaMenu'
import type { LayoutLeaf } from '@src/lib/workspaces/layout'
import { workspaceAreas } from '@src/lib/workspaces/matching'
import type { StatusContext } from '@src/lib/workspaces/WorkspaceStatus'
import { useLayoutEffect, useRef, useState } from 'react'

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
  reports: ReadonlySignal<DiagnosticReader>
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
  const report = reports.value(group)
  if (compact && !report.problems.length) return null
  const fixers = recoveryChoices(
    { opening, editors, group, arrangement, compact },
    areas,
    report
  )
  return (
    <ProblemControl
      problems={report.problems}
      owner={group.id}
      doc={report.kind === 'text' ? group.editor.state.doc : undefined}
      root={root}
      label={label}
      compact={compact}
      fixers={fixers}
      onFix={(choice) => {
        pending.current?.abort()
        pending.current = new AbortController()
        void choice
          .run(pending.current.signal)
          .then((error) => {
            if (error) trap(error)
          })
          .catch(reportRejection)
      }}
    />
  )
}

function ProblemControl({
  owner,
  compact,
  fixers,
  onFix,
  ...button
}: Pick<
  ComponentProps<typeof ProblemButton>,
  'problems' | 'doc' | 'root' | 'label'
> & {
  compact?: LayoutLeaf
  owner?: symbol
  fixers: Choice[]
  onFix: (choice: Choice) => void
}) {
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => setOpen(false), [owner])
  const trigger = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    if (open) search.current?.focus({ preventScroll: true })
  }, [open])
  const first = fixers[0]
  const enabled = !!button.problems.length && !!first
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
            ? (first.actionLabel ?? 'Fix in ' + first.area.label)
            : undefined
        }
        fix={() => fix(first)}
        picker={compact ? undefined : { open, show: () => setOpen(true) }}
      />
      {open && enabled && (
        <AddAreaMenu
          label="Fix in"
          areas={fixers.map(({ area, actionLabel }) =>
            actionLabel ? { ...area, label: actionLabel } : area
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
