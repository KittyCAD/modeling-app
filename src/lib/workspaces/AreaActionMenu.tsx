import { Menu, Portal } from '@headlessui/react'
import { useId, type ReactNode } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import { getActionButtonClasses } from '@src/components/actionButtonStyles'

/** Anchor secondary actions to their own trigger, even in a narrow or scrolling Area. */
export function AreaActionMenu({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  const anchorName = '--area-actions-' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  return (
    <Menu as="div" className="inline-flex">
      <Menu.Button
        type="button"
        className={getActionButtonClasses({ variant: 'ghost', size: 'sm' })}
        style={{ anchorName }}
      >
        {label}
        <CustomIcon name="caretDown" aria-hidden />
      </Menu.Button>
      <Portal>
        <Menu.Items
          className="studio-menu fixed z-50 flex w-max max-w-[calc(100vw-1rem)] max-h-[min(45vh,24rem)] overflow-y-auto flex-col p-1 text-sm"
          style={{
            positionAnchor: anchorName,
            right: 'anchor(right)',
            top: 'anchor(bottom)',
            marginTop: 4,
            positionTryFallbacks:
              'flip-block, flip-inline, flip-block flip-inline',
          }}
        >
          {children}
        </Menu.Items>
      </Portal>
    </Menu>
  )
}
