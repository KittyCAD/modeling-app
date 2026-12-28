import { getActionButtonClasses } from '@src/components/actionButtonStyles'

export const defaultStatusBarItemClassNames = getActionButtonClasses({
  variant: 'ghost',
  size: 'sm',
  className: 'self-center disabled:!bg-transparent',
})

export const statusBarIconClasses = getActionButtonClasses({
  variant: 'ghost',
  size: 'sm',
  iconOnly: true,
  className: 'self-center disabled:!bg-transparent',
})

export const statusBarTextClasses =
  'inline-flex h-7 items-center self-center gap-1 px-2 text-xs font-medium text-2'
