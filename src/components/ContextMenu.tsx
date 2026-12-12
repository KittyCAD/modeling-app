import { Dialog } from '@headlessui/react'
import type { MouseEvent, RefObject } from 'react'
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import toast from 'react-hot-toast'
import { useHotkeys } from 'react-hotkeys-hook'

import type { ActionIconProps } from '@src/components/ActionIcon'
import { ActionIcon } from '@src/components/ActionIcon'
import Tooltip from '@src/components/Tooltip'
import usePlatform from '@src/hooks/usePlatform'
import { hotkeyDisplay, type HotkeySequence } from '@src/lib/hotkeys'

export interface ContextMenuProps
  extends Omit<React.HTMLAttributes<HTMLUListElement>, 'children'> {
  items?: React.ReactElement[]
  menuTargetElement?: RefObject<HTMLElement | null>
  guard?: (e: globalThis.MouseEvent) => boolean
  event?: 'contextmenu' | 'mouseup'
  callback?: (event: globalThis.MouseEvent) => void
}

const DefaultContextMenuItems = [
  <ContextMenuItemCopy />,
  // add more default context menu items here
]

export const ContextMenu = memo(function ContextMenu({
  items = DefaultContextMenuItems,
  menuTargetElement,
  className,
  guard,
  event = 'contextmenu',
  callback,
  ...props
}: ContextMenuProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [windowSize, setWindowSize] = useState({
    width: globalThis?.window?.innerWidth,
    height: globalThis?.window?.innerHeight,
  })
  const [position, setPosition] = useState({ x: 0, y: 0 })
  const [dialogPosition, setDialogPosition] = useState({ top: 0, left: 0 })
  useHotkeys('esc', () => setOpen(false), {
    enabled: open,
  })
  const handleContextMenu = useCallback(
    (e: globalThis.MouseEvent) => {
      if (callback) {
        callback(e)
      }
      if (guard && !guard(e)) return
      e.preventDefault()
      // This stopPropagation is needed in case multiple nested items use a separate context menu each,
      // which would cause the parent context menu to receive the event even if the child was clicked on.
      // Eg. this happens in FileTree causing a bug where the parent folder is going into renaming mode when trying to rename a child.
      e.stopPropagation()
      setPosition({ x: e.clientX, y: e.clientY })
      setOpen(true)
    },
    [guard, setPosition, setOpen, callback]
  )

  const onDialogMouseUp = useCallback((e: MouseEvent) => {
    // Prevent mouseup event to propagate to EngineStream's handleMouseUp which would update the selection depending
    // on what's behind the ContextMenu at the position of the mouse.
    // Bug without this:
    // - Open ContextMenu
    // - Click on an item in the ContextMenu and see how what's behind will get selected.
    e.stopPropagation()
  }, [])

  const onCloseDialog = useCallback(() => {
    setOpen(false)
  }, [])

  useLayoutEffect(() => {
    if (!open || !dialogRef.current) return

    const { width, height } = dialogRef.current.getBoundingClientRect()
    setDialogPosition({
      top: Math.max(0, Math.min(position.y, windowSize.height - height)),
      left: Math.max(0, Math.min(position.x, windowSize.width - width)),
    })
  }, [open, position, windowSize, items])

  // Listen for window resize to update context menu position
  useEffect(() => {
    const handleResize = () => {
      setWindowSize({
        width: globalThis?.window?.innerWidth,
        height: globalThis?.window?.innerHeight,
      })
    }
    globalThis?.window?.addEventListener('resize', handleResize)
    return () => {
      globalThis?.window?.removeEventListener('resize', handleResize)
    }
  }, [])

  // Add context menu listener to target once mounted
  useEffect(() => {
    menuTargetElement?.current?.addEventListener(event, handleContextMenu)
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
      menuTargetElement?.current?.removeEventListener(event, handleContextMenu)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
  }, [menuTargetElement?.current, callback])

  return (
    <Dialog open={open} onClose={onCloseDialog} onMouseUp={onDialogMouseUp}>
      <div
        className="fixed inset-0 z-50 w-screen h-screen"
        onContextMenu={(e) => {
          e.preventDefault()
          setPosition({ x: e.clientX, y: e.clientY })
        }}
      >
        <Dialog.Backdrop className="fixed z-10 inset-0" />
        <Dialog.Panel
          ref={dialogRef}
          className={`w-52 max-w-full max-h-screen overflow-y-auto fixed bg-chalkboard-10 dark:bg-chalkboard-90
          border border-solid border-chalkboard-10 dark:border-chalkboard-90 rounded
          shadow-lg backdrop:fixed backdrop:inset-0 backdrop:bg-primary ${className}`}
          style={{
            ...dialogPosition,
            ...props.style,
          }}
        >
          <ul
            {...props}
            className="relative flex flex-col gap-0.5 items-stretch content-stretch"
            onClick={() => setOpen(false)}
          >
            {items.map((item, i) => (
              <Fragment key={`${i}-${item.key}`}>{item}</Fragment>
            ))}
          </ul>
        </Dialog.Panel>
      </div>
    </Dialog>
  )
  // ContextMenu's items prop always sets a static array, but it's a new ref each time.
  // This prevents the unnecessary rerender.
})

export function ContextMenuDivider() {
  return <hr className="border-chalkboard-20 dark:border-chalkboard-80" />
}

interface ContextMenuItemProps {
  children: React.ReactNode
  icon?: ActionIconProps['icon']
  onClick?: () => void
  hotkey?: HotkeySequence
  'data-testid'?: string
  disabled?: boolean
  disabledReason?: string
}

export function ContextMenuItem(props: ContextMenuItemProps) {
  const { children, icon, onClick, hotkey, disabled } = props
  const platform = usePlatform()
  const tooltipId = useId()
  const disabledReason = disabled ? props.disabledReason : undefined

  return (
    <button
      disabled={disabled && !disabledReason}
      aria-disabled={disabledReason ? true : undefined}
      aria-describedby={disabledReason ? tooltipId : undefined}
      data-testid={props['data-testid']}
      className="flex items-center gap-2 py-1 px-2 cursor-pointer hover:bg-chalkboard-20 dark:hover:bg-chalkboard-80 border-none text-left aria-disabled:cursor-not-allowed aria-disabled:bg-chalkboard-20/50 aria-disabled:text-chalkboard-60 dark:aria-disabled:bg-chalkboard-90 dark:aria-disabled:text-chalkboard-40"
      onClick={(event) => {
        if (disabled) {
          event.stopPropagation()
          return
        }
        onClick?.()
      }}
    >
      {icon && <ActionIcon icon={icon} bgClassName="!bg-transparent" />}
      <div className="flex-1">{children}</div>
      {hotkey && (
        <kbd className="hotkey">{hotkeyDisplay(hotkey, platform)}</kbd>
      )}
      {disabledReason && (
        <Tooltip id={tooltipId} aria-hidden="true">
          {disabledReason}
        </Tooltip>
      )}
    </button>
  )
}

interface ContextMenuItemCopyProps {
  toBeCopiedContent?: string
  toBeCopiedLabel?: string
}

export function ContextMenuItemCopy({
  toBeCopiedContent = globalThis.window?.getSelection()?.toString(),
  toBeCopiedLabel = 'selection',
}: ContextMenuItemCopyProps) {
  return (
    <ContextMenuItem
      icon="clipboardPlus"
      onClick={() => {
        if (toBeCopiedContent) {
          globalThis?.navigator?.clipboard
            .writeText(toBeCopiedContent)
            .then(() =>
              toast.success(`Copied ${toBeCopiedLabel} to clipboard.`)
            )
            .catch(() =>
              toast.error(`Failed to copy ${toBeCopiedLabel} to clipboard.`)
            )
        }
      }}
    >
      Copy
    </ContextMenuItem>
  )
}
