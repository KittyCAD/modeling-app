import { type ComponentPropsWithRef, useState } from 'react'
import { useReducedMotion } from '@src/lib/settings/ReduceMotionContext'
import styles from './ZookeeperPromptField.module.css'

export function ZookeeperPromptField({
  className,
  children,
  ...props
}: Omit<ComponentPropsWithRef<'div'>, 'onBlur'>) {
  const reduced = useReducedMotion()
  const [animateFocus, setAnimateFocus] = useState(true)
  return (
    <div
      {...props}
      data-zookeeper-prompt=""
      className={`${styles.field} rounded-md bg-2 focus-within:bg-3/50 ${className ?? ''}`}
      onBlur={(event) => {
        if (event.target instanceof HTMLTextAreaElement) setAnimateFocus(false)
      }}
    >
      <span
        className={`${styles.focusOutline} ${animateFocus && !reduced ? styles.sweep : ''}`}
      >
        <svg width="100%" height="100%" aria-hidden="true">
          <rect width="100%" height="100%" rx="6" pathLength="100" />
        </svg>
      </span>
      {children}
    </div>
  )
}
