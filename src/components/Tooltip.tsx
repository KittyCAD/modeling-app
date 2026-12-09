// We do use all the classes in this file currently, but we
// index into them with styles[position], which CSS Modules doesn't pick up.

import { forwardRef, useEffect, useRef } from 'react'
import styles from './Tooltip.module.css'

export const RICH_TOOLTIP_SURFACE_CLASS_NAME =
  '!text-left text-wrap !text-xs !p-0 !pb-2 flex !w-72 flex-col items-stretch'

type TooltipSurfaceProps = React.ComponentPropsWithoutRef<'div'>

export const TooltipSurface = forwardRef<HTMLDivElement, TooltipSurfaceProps>(
  function TooltipSurface({ className = '', ...props }, ref) {
    return (
      <div
        ref={ref}
        className={`rounded ${styles.tooltip} ${className}`}
        {...props}
      />
    )
  }
)

type TopOrBottom = 'top' | 'bottom'
type LeftOrRight = 'left' | 'right'
type Corner = `${TopOrBottom}-${LeftOrRight}`
type TooltipPosition = TopOrBottom | LeftOrRight | Corner

export interface TooltipProps extends React.HTMLProps<HTMLDivElement> {
  position?: TooltipPosition
  wrapperClassName?: string
  contentClassName?: string
  wrapperStyle?: React.CSSProperties
  hoverOnly?: boolean
  hoverDelay?: number
  inert?: boolean
}

function supportsNativeAnchorPositioning() {
  return (
    typeof CSS !== 'undefined' &&
    CSS.supports('position-anchor', 'auto') &&
    CSS.supports('top', 'anchor(bottom)')
  )
}

// Browser-native anchor positioning is still uneven, so keep a direct
// rectangle-based fallback for popover tooltips.
function positionTooltipFromTrigger(
  tooltip: HTMLElement,
  trigger: HTMLElement,
  position: TooltipPosition
) {
  const triggerBox = trigger.getBoundingClientRect()
  const tooltipBox = tooltip.getBoundingClientRect()

  let left = triggerBox.left
  let top = triggerBox.top

  switch (position) {
    case 'top':
      left = triggerBox.left + triggerBox.width / 2 - tooltipBox.width / 2
      top = triggerBox.top - tooltipBox.height
      break
    case 'top-left':
      left = triggerBox.left
      top = triggerBox.top - tooltipBox.height
      break
    case 'top-right':
      left = triggerBox.right - tooltipBox.width
      top = triggerBox.top - tooltipBox.height
      break
    case 'right':
      left = triggerBox.right
      top = triggerBox.top + triggerBox.height / 2 - tooltipBox.height / 2
      break
    case 'bottom':
      left = triggerBox.left + triggerBox.width / 2 - tooltipBox.width / 2
      top = triggerBox.bottom
      break
    case 'bottom-left':
      left = triggerBox.left
      top = triggerBox.bottom
      break
    case 'bottom-right':
      left = triggerBox.right - tooltipBox.width
      top = triggerBox.bottom
      break
    case 'left':
      left = triggerBox.left - tooltipBox.width
      top = triggerBox.top + triggerBox.height / 2 - tooltipBox.height / 2
      break
  }

  Object.assign(tooltip.style, {
    bottom: 'auto',
    inset: 'auto',
    left: `${left}px`,
    position: 'fixed',
    right: 'auto',
    top: `${top}px`,
    transform: 'none',
  })
}

export default function Tooltip({
  children,
  position = 'top',
  wrapperClassName: className,
  contentClassName,
  wrapperStyle = {},
  hoverOnly = false,
  hoverDelay = 0,
  inert = true,
  ...rest
}: TooltipProps) {
  const tooltip = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (tooltip.current === null) {
      return
    }
    const parent = tooltip.current.parentElement
    if (!parent) {
      return
    }

    let hoverTimeout: number | undefined
    const updateFallbackPosition = () => {
      if (tooltip.current && !supportsNativeAnchorPositioning()) {
        positionTooltipFromTrigger(tooltip.current, parent, position)
      }
    }

    const show = () => {
      window.clearTimeout(hoverTimeout)
      const currentTooltip = tooltip.current
      if (!currentTooltip) return

      currentTooltip.showPopover({ source: parent })
      updateFallbackPosition()

      if (!supportsNativeAnchorPositioning()) {
        window.addEventListener('resize', updateFallbackPosition)
        window.addEventListener('scroll', updateFallbackPosition, true)
      }
    }
    const showOnHover = () => {
      if (hoverDelay === 0) {
        show()
        return
      }
      window.clearTimeout(hoverTimeout)
      hoverTimeout = window.setTimeout(show, hoverDelay)
    }
    const showOnFocus = () => {
      if (!hoverOnly || hoverDelay === 0) show()
    }
    const hide = () => {
      window.clearTimeout(hoverTimeout)
      window.removeEventListener('resize', updateFallbackPosition)
      window.removeEventListener('scroll', updateFallbackPosition, true)
      tooltip.current?.hidePopover()
    }
    const hideOnActivation = (event: MouseEvent) => {
      // Rich cards are interactive, but activating their trigger ends the help.
      if (
        event.target instanceof Node &&
        tooltip.current?.contains(event.target)
      ) {
        return
      }
      hide()
    }

    parent.addEventListener('mouseenter', showOnHover)
    parent.addEventListener('mouseleave', hide)
    parent.addEventListener('focus', showOnFocus)
    parent.addEventListener('blur', hide)
    parent.addEventListener('click', hideOnActivation)
    if (hoverDelay > 0) parent.addEventListener('pointerdown', hide)

    return () => {
      window.clearTimeout(hoverTimeout)
      parent.removeEventListener('mouseenter', showOnHover)
      parent.removeEventListener('mouseleave', hide)
      parent.removeEventListener('focus', showOnFocus)
      parent.removeEventListener('blur', hide)
      parent.removeEventListener('click', hideOnActivation)
      parent.removeEventListener('pointerdown', hide)
      window.removeEventListener('resize', updateFallbackPosition)
      window.removeEventListener('scroll', updateFallbackPosition, true)
    }
  }, [position, hoverDelay, hoverOnly])
  return (
    <div
      popover="hint"
      ref={tooltip}
      inert={inert}
      role="tooltip"
      className={`p-3 ${
        position !== 'left' && position !== 'right' ? 'px-0' : ''
      } ${styles.tooltipWrapper} ${hoverOnly ? '' : styles.withFocus} ${
        styles[position]
      } ${className}`}
      style={wrapperStyle}
      {...rest}
    >
      <TooltipSurface className={contentClassName}>{children}</TooltipSurface>
    </div>
  )
}
