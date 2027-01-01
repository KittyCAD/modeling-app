import styles from './ActionButton.module.css'

const variants = {
  primary: styles.primary,
  accent: styles.accent,
  secondary: styles.secondary,
  zookeeper: styles.zookeeper,
  ghost: styles.ghost,
  destructive: styles.destructive,
}
const sizes = { sm: styles.sm, md: styles.md, lg: styles.lg }
export type ActionButtonVariant = keyof typeof variants
export type ActionButtonSize = keyof typeof sizes

export function getProjectHeaderButtonClasses(highlight = false) {
  return getActionButtonClasses({
    variant: highlight ? 'secondary' : 'ghost',
    size: 'sm',
    className: highlight ? styles.attention : 'disabled:!bg-transparent',
  })
}

export function getActionButtonClasses({
  variant,
  size = 'md',
  iconOnly = false,
  hasIconStart = false,
  hasIconEnd = false,
  className = '',
}: {
  variant?: ActionButtonVariant
  size?: ActionButtonSize
  iconOnly?: boolean
  hasIconStart?: boolean
  hasIconEnd?: boolean
  className?: string
}) {
  if (variant) {
    return [
      styles.button,
      variants[variant],
      sizes[size],
      iconOnly && styles.iconOnly,
      className,
    ]
      .filter(Boolean)
      .join(' ')
  }
  return `action-button leading-[0.7] p-0 m-0 group text-xs leading-none flex items-center gap-2 rounded-sm border-solid border border-chalkboard-30 hover:border-chalkboard-40 enabled:dark:border-chalkboard-70 dark:hover:border-chalkboard-60 dark:bg-chalkboard-90/50 text-chalkboard-100 dark:text-chalkboard-10 ${
    hasIconStart ? (hasIconEnd ? 'px-0' : 'pr-2') : hasIconEnd ? 'pl-2' : 'px-2'
  } ${className}`
}
