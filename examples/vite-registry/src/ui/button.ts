import { cva } from 'class-variance-authority'
import type { VariantProps } from 'class-variance-authority'

export const buttonVariants = cva('ui-button', {
  variants: {
    variant: {
      primary: 'ui-button--primary',
      outline: 'ui-button--outline',
      ghost: 'ui-button--ghost',
    },
    size: {
      default: null,
      large: 'ui-button--large',
    },
  },
  defaultVariants: { variant: 'outline', size: 'default' },
})

export type ButtonVariant = NonNullable<VariantProps<typeof buttonVariants>['variant']>
