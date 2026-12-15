import { type ReactNode, useId } from 'react'
import Tooltip from '@src/components/Tooltip'

export function DisabledControlTooltip({
  reason,
  label,
  children,
  className,
  contentClassName,
  stopClickPropagation = false,
}: {
  reason?: string
  label?: string
  children: ReactNode
  className?: string
  contentClassName?: string
  stopClickPropagation?: boolean
}) {
  const id = useId()

  return (
    <div
      className={reason ? className : 'contents'}
      role={reason ? 'group' : undefined}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Keyboard users need a focus target for the disabled control's explanation.
      tabIndex={reason ? 0 : undefined}
      aria-label={reason ? label : undefined}
      aria-describedby={reason ? id : undefined}
      onClick={
        reason && stopClickPropagation
          ? (event) => event.stopPropagation()
          : undefined
      }
    >
      <div className={reason ? 'pointer-events-none' : 'contents'}>
        {children}
      </div>
      {reason && (
        <Tooltip
          id={id}
          aria-hidden="true"
          keepInViewport
          contentClassName={contentClassName}
        >
          {reason}
        </Tooltip>
      )}
    </div>
  )
}
