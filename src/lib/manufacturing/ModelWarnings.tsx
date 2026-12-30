import { posix } from '@chainner/node-path'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { type Part, stepExtension } from '@src/lib/manufacturing/part'
import styles from './Factory.module.css'

// Only fold names for the advisory. Selection and submission use exact paths.
export function duplicateModels(entries: readonly string[]) {
  const groups = new Map<string, string[]>()
  for (const entry of new Set(entries)) {
    const name = posix.parse(entry).name.toLowerCase()
    const group = groups.get(name)
    if (group) group.push(entry)
    else groups.set(name, [entry])
  }
  const duplicates = new Map<string, string[]>()
  for (const group of groups.values()) {
    if (group.length > 1) {
      for (const entry of group) duplicates.set(entry, group)
    }
  }
  return duplicates
}

export function ModelWarnings({
  part,
  duplicates,
  onRetry,
  reviewAgain,
  focus,
}: {
  part: Pick<Part, 'entry' | 'modelWarning'>
  duplicates?: readonly string[]
  onRetry?: () => void
  reviewAgain?: boolean
  focus?: boolean
}) {
  const warning = part.modelWarning
  const unverified = !!warning || stepExtension.test(part.entry)
  if (!unverified && !duplicates) return null
  return (
    <div
      className={styles.submissionWarning}
      role={reviewAgain ? 'alert' : 'status'}
      tabIndex={focus ? -1 : undefined}
      ref={focus ? focusWarning : undefined}
    >
      <div className="flex items-start gap-2">
        <CustomIcon
          name="triangleExclamation"
          className="mt-0.5 size-4 shrink-0 text-warn-50"
          aria-hidden
        />
        <div className="flex min-w-0 flex-col gap-1">
          {unverified && (
            <>
              <strong>Unable to verify this model</strong>
              <span>
                We couldn’t confirm that {part.entry} contains exactly one solid
                body. You can still request a quote.
              </span>
              {reviewAgain && (
                <span>
                  Nothing was submitted. Check the model, then confirm again to
                  continue.
                </span>
              )}
              {warning?.reason === 'unavailable' && onRetry && (
                <ActionButton
                  Element="button"
                  type="button"
                  variant="secondary"
                  onClick={onRetry}
                >
                  Retry
                </ActionButton>
              )}
            </>
          )}
          {duplicates && (
            <>
              <strong>Possible duplicate part</strong>
              <span>
                These files share a name. Check that you want each quoted as a
                separate part.
              </span>
              <ul className="m-0 pl-4">
                {duplicates.map((path) => (
                  <li key={path}>{path}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function focusWarning(element: HTMLDivElement | null) {
  element?.focus()
  element?.scrollIntoView({ block: 'nearest' })
}
