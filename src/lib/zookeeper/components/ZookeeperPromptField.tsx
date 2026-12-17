import { type ComponentPropsWithoutRef, useState } from 'react'
import styles from './ZookeeperPromptField.module.css'

export function ZookeeperPromptField({
  className,
  children,
  ...props
}: Omit<ComponentPropsWithoutRef<'div'>, 'onBlur'>) {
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
        className={`${styles.focusOutline} ${animateFocus ? styles.sweep : ''}`}
      >
        <svg width="100%" height="100%" aria-hidden="true">
          <rect width="100%" height="100%" rx="6" pathLength="100" />
        </svg>
      </span>
      {children}
    </div>
  )
}
