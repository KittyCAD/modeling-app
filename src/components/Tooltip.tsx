// We do use all the classes in this file currently, but we
// index into them with styles[position], which CSS Modules doesn't pick up.

import { createContext, forwardRef, useContext, useEffect, useRef } from 'react'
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
  hoverDelayMs?: number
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

export const TooltipBelowContext = createContext(false)

export default function Tooltip({
  children,
  position: preferred = 'top',
  wrapperClassName: className,
  contentClassName,
  wrapperStyle = {},
  hoverOnly = false,
  hoverDelayMs = 0,
  keepInViewport: clamp,
  inert = true,
  ...rest
}: TooltipProps) {
  const below = useContext(TooltipBelowContext)
  const position = below
    ? (preferred.replace(/^top/, 'bottom') as TooltipPosition)
    : preferred
  const keepInViewport = clamp ?? below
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
      const top = box.top < 0 && position === 'top' ? trigger.bottom : box.top
      element.style.top = `${Math.max(0, Math.min(top, window.innerHeight - box.height))}px`
      element.style.left = `${Math.max(0, Math.min(box.left, window.innerWidth - box.width))}px`
    }

    let hoverTimer: number | undefined
    const show = () => {
      window.clearTimeout(hoverTimer)
      const currentTooltip = tooltip.current
      if (!currentTooltip) return

      currentTooltip.showPopover({ source: parent })
      updateFallbackPosition()

      if (keepInViewport || !supportsNativeAnchorPositioning()) {
        window.addEventListener('resize', updateFallbackPosition)
        window.addEventListener('scroll', updateFallbackPosition, true)
      }
    }
    const onMouseEnter = () => {
      if (hoverDelayMs <= 0) return show()
      // zds-performance-exception: input-protocol -- Require hover intent for opt-in hints only. Focus and clicks stay immediate.
      hoverTimer = window.setTimeout(show, hoverDelayMs)
    }
    const hide = () => {
      window.clearTimeout(hoverTimer)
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

    parent.addEventListener('mouseenter', onMouseEnter)
    parent.addEventListener('mouseleave', hide)
    parent.addEventListener('focus', show)
    parent.addEventListener('blur', hide)
    parent.addEventListener('click', hideOnActivation)

    return () => {
      window.clearTimeout(hoverTimer)
      parent.removeEventListener('mouseenter', onMouseEnter)
      parent.removeEventListener('mouseleave', hide)
      parent.removeEventListener('focus', show)
      parent.removeEventListener('blur', hide)
      parent.removeEventListener('click', hideOnActivation)
      window.removeEventListener('resize', updateFallbackPosition)
      window.removeEventListener('scroll', updateFallbackPosition, true)
    }
  }, [position, keepInViewport, hoverDelayMs])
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
