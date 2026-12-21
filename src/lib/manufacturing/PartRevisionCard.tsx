import type { SubmittedPart } from '@kittycad/lib'
import type { DraftPart } from '@src/lib/manufacturing/draft'
import { Fragment, type ReactNode } from 'react'

type Part = SubmittedPart | DraftPart
interface Comparison {
  part: Part
  previous?: readonly Part[]
}

const pathOf = (part: Part) => ('entry' in part ? part.entry : part.path)
const versionOf = (part: Part) =>
  'project' in part ? part.project.version : part.project_version_id
function drawings(part: Part) {
  return 'entry' in part
    ? (part.drawings ?? [])
    : (part.supporting_files ?? []).map((file) => ({
        path: file.path,
        version: file.project_version_id,
      }))
}
function specs(part: Part) {
  return 'specs' in part ? part.specs : part
}

const labels = ['Material', 'Finish', 'Quantity', 'Notes'] as const

function values(part: Part) {
  const { material, finish, quantity, notes } = specs(part)
  return [
    material,
    finish,
    quantity?.toString(),
    notes?.trim() ? notes : undefined,
  ]
}

function fields({ part, previous }: Comparison) {
  const before = previous?.find((item) => pathOf(item) === pathOf(part))
  const original = before && values(before)
  const current = values(part)
  return labels.map((label, index) => ({
    label,
    from: original?.[index] ?? 'None',
    to: current[index] ?? 'None',
    changed: !!original && original[index]?.trim() !== current[index]?.trim(),
  }))
}

export function RevisionFields({ part, previous }: Comparison) {
  const hideEmptyNotes = !previous && 'entry' in part && !part.specs.notes
  return (
    <>
      {fields({ part, previous }).map(({ label, from, to, changed }) =>
        label === 'Notes' && hideEmptyNotes ? null : (
          <Fragment key={label}>
            <dt className={changed ? 'font-semibold !text-default' : undefined}>
              {label}
            </dt>
            <dd>
              {changed ? (
                <span className="block rounded-md bg-primary/15 p-2">
                  <span className="block">
                    <span className="font-medium">Before: </span>
                    {from}
                  </span>
                  <strong className="block">Now: {to}</strong>
                </span>
              ) : (
                to
              )}
            </dd>
          </Fragment>
        )
      )}
    </>
  )
}

function fileChanges(part: Part, before: Part) {
  const changes: string[] = []
  if (
    versionOf(part) &&
    versionOf(before) &&
    versionOf(part) !== versionOf(before)
  )
    changes.push('Model version updated')
  const current = drawings(part)
  const existing = drawings(before)
  for (const pdf of current) {
    const prior = existing.find((file) => file.path === pdf.path)
    if (!prior) changes.push('PDF added: ' + pdf.path)
    else if (prior.version !== pdf.version)
      changes.push('PDF version updated: ' + pdf.path)
  }
  for (const pdf of existing) {
    if (!current.some((file) => file.path === pdf.path))
      changes.push('PDF removed: ' + pdf.path)
  }
  return changes
}

const card =
  'min-w-0 rounded-lg border-2 border-solid border-primary bg-primary/10 p-3 text-sm'
const badge =
  'inline-block rounded-full bg-primary px-2 py-1 text-xs font-semibold text-white'

export function PartRevisionCard({
  part,
  previous,
  children,
}: Comparison & { children: ReactNode }) {
  if (!previous?.length) return children
  const before = previous.find((item) => pathOf(item) === pathOf(part))
  const files = before ? fileChanges(part, before) : []
  if (
    before &&
    !files.length &&
    !fields({ part, previous }).some((field) => field.changed)
  )
    return children
  return (
    <section className={card} aria-label={pathOf(part)}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className={badge}>{before ? 'Updated' : 'Added'}</span>
        {files.map((change) => (
          <strong key={change}>{change}</strong>
        ))}
      </div>
      {children}
    </section>
  )
}

export function RemovedParts({
  parts,
  previous,
}: {
  parts: readonly Part[]
  previous?: readonly Part[]
}) {
  return previous
    ?.filter((item) => !parts.some((part) => pathOf(part) === pathOf(item)))
    .map((item) => (
      <div key={pathOf(item)} className={card}>
        <span className={badge}>Removed</span> {pathOf(item)}
      </div>
    ))
}
