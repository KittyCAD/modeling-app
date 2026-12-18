import { type ComponentPropsWithRef, useState } from 'react'
import { useReducedMotion } from '@src/lib/settings/ReduceMotionContext'
import styles from './ZookeeperPromptField.module.css'

export function ZookeeperPromptField({
  className,
  children,
  ...props
}: Omit<ComponentPropsWithRef<'div'>, 'onBlur'>) {
  const reduced = useReducedMotion()
  const [firstFocus, setFirstFocus] = useState(true)
  const effect = firstFocus ? styles.sweep : styles.pulse
  return (
    <div
      {...props}
      data-zookeeper-prompt=""
      className={`${styles.field} rounded-md bg-2 ${className ?? ''}`}
      onBlur={(event) => {
        if (event.target instanceof HTMLTextAreaElement) setFirstFocus(false)
      }}
    >
      <span
        data-testid="zookeeper-prompt-outline"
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
