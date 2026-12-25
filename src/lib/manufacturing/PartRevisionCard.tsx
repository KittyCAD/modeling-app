import type { DraftPart } from '@src/lib/manufacturing/draft'
import { Fragment, type ReactNode } from 'react'

interface Comparison {
  part: DraftPart
  previous?: ReadonlyMap<string, DraftPart>
}

// Match a submitted part once. Re-adding its original file after an explicit
// replacement creates a separate card, even if the specifications match.
export function revisionSources(
  parts: readonly DraftPart[],
  submitted?: readonly DraftPart[]
) {
  if (!submitted?.length) return
  const sources = new Map(submitted.map((part) => [part.entry, part]))
  const replaced = new Set(parts.map((part) => part.replaces))
  const byEntry = new Map<string, DraftPart>()
  for (const part of parts) {
    if (!part.replaces && replaced.has(part.entry)) continue
    const source = sources.get(part.replaces ?? part.entry)
    if (source) byEntry.set(part.entry, source)
  }
  return byEntry
}

const labels = ['Material', 'Finish', 'Quantity', 'Notes'] as const

function values(part: DraftPart) {
  const { material, finish, quantity, notes } = part.specs
  return [
    material,
    finish,
    quantity?.toString(),
    notes?.trim() ? notes : undefined,
  ]
}

function fields({ part, previous }: Comparison) {
  const before = previous?.get(part.entry)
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
  const hideEmptyNotes = !previous && !part.specs.notes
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

function fileChanges(part: DraftPart, before: DraftPart) {
  const changes: string[] = []
  if (part.entry !== before.entry) {
    changes.push(`Model: ${before.entry} → ${part.entry}`)
  } else if (
    part.project.version &&
    before.project.version &&
    part.project.version !== before.project.version
  )
    changes.push('Model version updated')
  const current = part.drawings ?? []
  const existing = before.drawings ?? []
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
  if (!previous) return children
  const before = previous.get(part.entry)
  const files = before ? fileChanges(part, before) : []
  if (
    before &&
    !files.length &&
    !fields({ part, previous }).some((field) => field.changed)
  )
    return children
  return (
    <section className={card} aria-label={part.entry}>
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
  parts: readonly DraftPart[]
  previous?: readonly DraftPart[]
}) {
  return previous
    ?.filter(
      (item) =>
        !parts.some((part) => (part.replaces ?? part.entry) === item.entry)
    )
    .map((item) => (
      <div key={item.entry} className={card}>
        <span className={badge}>Removed</span> {item.entry}
      </div>
    ))
}
