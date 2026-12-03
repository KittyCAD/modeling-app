import { CustomIcon } from '@src/components/CustomIcon'
import { useId, type ReactNode } from 'react'

export function HomeLibrarySection({
  title,
  expanded,
  onToggle,
  actions,
  children,
}: {
  title: string
  expanded: boolean
  onToggle: () => void
  actions?: ReactNode
  children: ReactNode
}) {
  const contentId = useId()
  return (
    <section
      aria-label={title}
      className="border-t b-4 pt-3 first-of-type:border-t-0"
    >
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="text-2xl font-bold">
          <button
            type="button"
            aria-label={`${expanded ? 'Collapse' : 'Expand'} ${title}`}
            aria-expanded={expanded}
            aria-controls={contentId}
            onClick={onToggle}
            className="flex items-center gap-2 rounded hover:text-primary focus-visible:outline focus-visible:outline-primary"
          >
            <CustomIcon
              name="caretDown"
              className={`h-5 w-5 ${expanded ? '' : '-rotate-90'}`}
            />
            {title}
          </button>
        </h2>
        {actions && (
          <div
            role="group"
            aria-label="Library actions"
            className="flex flex-wrap items-center gap-2"
          >
            {actions}
          </div>
        )}
      </div>
      <div id={contentId} hidden={!expanded}>
        {children}
      </div>
    </section>
  )
}
