import { useId } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'

export interface VisibilityToggleProps {
  disabledReason?: string
  visible: boolean
  onVisibilityChange: () => unknown
}

export const VisibilityToggle = ({
  visible,
  disabledReason,
  onVisibilityChange,
}: VisibilityToggleProps) => {
  const tooltipId = useId()
  const revealOnHover = visible && !disabledReason
  return (
    <button
      type="button"
      aria-disabled={disabledReason ? true : undefined}
      aria-label={visible ? 'Hide' : 'Show'}
      aria-describedby={disabledReason ? tooltipId : undefined}
      onClick={disabledReason ? undefined : onVisibilityChange}
      className={`p-0 m-0 border-transparent aria-disabled:cursor-not-allowed ${revealOnHover ? 'invisible hover:visible group-hover/visibilityToggle:visible focus-visible:visible group-focus-visible/visibilityToggle:visible' : ''}`}
      data-testid="feature-tree-visibility-toggle"
    >
      <CustomIcon
        name={visible ? 'eyeOpen' : 'eyeCrossedOut'}
        className={`w-5 h-5 ${disabledReason ? 'opacity-40' : ''}`}
      />
      {disabledReason && (
        <Tooltip
          id={tooltipId}
          position="right"
          keepInViewport
          contentClassName="text-sm"
        >
          {disabledReason}
        </Tooltip>
      )}
    </button>
  )
}
