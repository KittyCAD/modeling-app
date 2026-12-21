import type { ComponentPropsWithRef } from 'react'
import { useReducedMotion } from '@src/lib/settings/ReduceMotionContext'
import styles from './ZookeeperPromptField.module.css'

export function ZookeeperPromptField({
  className,
  children,
  onIntroSweepEnd,
  ...props
}: ComponentPropsWithRef<'div'> & { onIntroSweepEnd?: () => void }) {
  const reduced = useReducedMotion()
  const effect = onIntroSweepEnd ? styles.sweep : styles.pulse
  return (
    <div
      {...props}
      data-zookeeper-prompt=""
      className={`${styles.field} rounded-md bg-2 ${className ?? ''}`}
    >
      <span
        data-testid="zookeeper-prompt-outline"
        onAnimationEnd={(event) => {
          if (event.target === event.currentTarget && !event.pseudoElement)
            onIntroSweepEnd?.()
        }}
        className={`${styles.focusOutline} ${reduced ? '' : effect}`}
      >
        <svg width="100%" height="100%" aria-hidden="true">
          <rect width="100%" height="100%" rx="6" pathLength="100" />
        </svg>
      </span>
      {children}
    </div>
  )
}
