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
  keepInViewport?: boolean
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
  keepInViewport = false,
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

    const updateFallbackPosition = () => {
      const element = tooltip.current
      if (!element) return

      if (keepInViewport || !supportsNativeAnchorPositioning()) {
        positionTooltipFromTrigger(element, parent, position)
      }
      if (!keepInViewport) return

      const box = element.getBoundingClientRect()
      const trigger = parent.getBoundingClientRect()
      // Flip side tooltips before clamping so the trigger stays visible.
      let left = box.left
      if (
        position === 'right' &&
        box.right > window.innerWidth &&
        trigger.left >= box.width
      ) {
        left = trigger.left - box.width
      } else if (
        position === 'left' &&
        box.left < 0 &&
        trigger.right + box.width <= window.innerWidth
      ) {
        left = trigger.right
      }
      const top = box.top < 0 && position === 'top' ? trigger.bottom : box.top
      element.style.top = `${Math.max(0, Math.min(top, window.innerHeight - box.height))}px`
      element.style.left = `${Math.max(0, Math.min(left, window.innerWidth - box.width))}px`
    }

    const show = () => {
      const currentTooltip = tooltip.current
      if (!currentTooltip) return

      currentTooltip.showPopover({ source: parent })
      updateFallbackPosition()

      if (keepInViewport || !supportsNativeAnchorPositioning()) {
        window.addEventListener('resize', updateFallbackPosition)
        window.addEventListener('scroll', updateFallbackPosition, true)
      }
    }
    const hide = () => {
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

    parent.addEventListener('mouseenter', show)
    parent.addEventListener('mouseleave', hide)
    parent.addEventListener('focus', show)
    parent.addEventListener('blur', hide)
    parent.addEventListener('click', hideOnActivation)

    return () => {
      parent.removeEventListener('mouseenter', show)
      parent.removeEventListener('mouseleave', hide)
      parent.removeEventListener('focus', show)
      parent.removeEventListener('blur', hide)
      parent.removeEventListener('click', hideOnActivation)
      window.removeEventListener('resize', updateFallbackPosition)
      window.removeEventListener('scroll', updateFallbackPosition, true)
    }
  }, [position, keepInViewport])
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
