import { useId, useState } from 'react'

import { CodeDiffView } from '@src/components/CodeDiffView'
import { CustomIcon } from '@src/components/CustomIcon'
import type { CommandReviewValidationDetails } from '@src/lib/commandTypes'
import type { ResolvedTheme } from '@src/lib/theme'

export function CodemodReviewDiff({
  details,
  resolvedTheme,
}: {
  details: CommandReviewValidationDetails
  resolvedTheme: ResolvedTheme
}) {
  const [expanded, setExpanded] = useState(false)
  const contentId = useId()

  return (
    <div className="mx-4 mb-3 overflow-hidden rounded-md border b-4/50">
      <button
        type="button"
        aria-label="Code changes"
        aria-controls={contentId}
        aria-expanded={expanded}
        onClick={() => setExpanded((current) => !current)}
        className="m-0 flex w-full items-center gap-2 border-0 bg-default px-3 py-2 text-left text-sm hover:bg-3/60 focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-primary"
      >
        <CustomIcon
          name="caretDown"
          className={`h-4 w-4 shrink-0 ${expanded ? '' : '-rotate-90'}`}
        />
        <span className="font-medium">Code changes</span>
      </button>
      {expanded && (
        <div id={contentId} className="border-t b-4/50 bg-default p-3">
          <CodeDiffView
            beforeText={details.currentCode}
            afterText={details.proposedCode}
            beforeLabel="Current file"
            afterLabel="Proposed file"
            language="kcl"
            resolvedTheme={resolvedTheme}
            compact
            testId="cmd-bar-codemod-diff"
          />
        </div>
      )}
    </div>
  )
}
