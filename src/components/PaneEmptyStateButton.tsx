import type { ComponentProps } from 'react'
import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import styles from './PaneEmptyStateButton.module.css'

export function PaneEmptyStateButton({
  icon,
  className = '',
  children,
  ...props
}: ComponentProps<'button'> & { icon: CustomIconName }) {
  return (
    <button
      type="button"
      className={styles.button + ' ' + className}
      {...props}
    >
      <CustomIcon name={icon} className="h-3.5 w-3.5 shrink-0" aria-hidden />
      {children}
    </button>
  )
}
