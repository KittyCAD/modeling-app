import { Menu, Portal } from '@headlessui/react'
import type { PropsWithChildren } from 'react'
import { useId } from 'react'

import { ActionIcon } from '@src/components/ActionIcon'

export const HeaderMenu = ({
  children,
  buttonLabel,
}: PropsWithChildren<{ buttonLabel?: string }>) => {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const anchorName = `--panel-header-menu-${id}`

  return (
    <Menu>
      <div className="relative">
        <Menu.Button
          data-header-menu=""
          aria-label={buttonLabel}
          className="!p-0 !bg-transparent hover:text-primary border-transparent dark:!border-transparent hover:!border-primary dark:hover:!border-chalkboard-70 ui-open:!border-primary dark:ui-open:!border-chalkboard-70 !outline-none focus-visible:ring-2 focus-visible:ring-primary"
          onClick={(e) => e.stopPropagation()}
          style={{ anchorName }}
        >
          <ActionIcon
            icon="three-dots"
            className="p-1"
            size="sm"
            bgClassName="bg-transparent dark:bg-transparent"
            iconClassName={'!text-chalkboard-90 dark:!text-chalkboard-40'}
          />
        </Menu.Button>
        <Portal>
          <Menu.Items
            popover="manual"
            className="fixed z-50 m-0 w-72 max-w-[calc(100vw-1rem)] max-h-[calc(100vh-1rem)] overflow-y-auto flex flex-col gap-1 divide-y divide-bg-3 align-stretch px-0 py-1 studio-menu"
            style={{
              positionAnchor: anchorName,
              right: `anchor(${anchorName} right)`,
              top: `anchor(${anchorName} bottom)`,
              left: 'auto',
              bottom: 'auto',
              marginTop: 4,
              positionTry: 'flip-block, flip-inline, flip-block flip-inline',
              positionTryFallbacks:
                'flip-block, flip-inline, flip-block flip-inline',
            }}
          >
            {children}
          </Menu.Items>
        </Portal>
      </div>
    </Menu>
  )
}
