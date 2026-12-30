import { Dialog } from '@headlessui/react'
import { useEffect, useRef } from 'react'

import { ActionButton } from '@src/components/ActionButton'
import type { CustomIconName } from '@src/components/CustomIcon'
import { platform } from '@src/lib/utils'

type DeleteConfirmationDialogProps = React.PropsWithChildren<{
  title: string
  onConfirm: () => void
  onDismiss: () => void
  confirmButtonText?: string
  confirmIcon?: CustomIconName
  dismissButtonText?: string
  confirmDisabled?: boolean
}>

export function DeleteConfirmationDialog({
  title,
  onConfirm,
  onDismiss,
  confirmButtonText = 'Delete',
  confirmIcon = 'trash',
  dismissButtonText = 'Cancel',
  confirmDisabled,
  children,
}: DeleteConfirmationDialogProps) {
  const dismissButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const onWindowKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onDismiss()
      }
    }

    window.addEventListener('keydown', onWindowKeyDown)
    return () => {
      window.removeEventListener('keydown', onWindowKeyDown)
    }
  }, [onDismiss])

  const cancelButton = (
    <ActionButton
      variant="secondary"
      size="md"
      key="cancel"
      ref={dismissButtonRef}
      Element="button"
      type="button"
      onClick={onDismiss}
    >
      {dismissButtonText}
    </ActionButton>
  )
  const confirmButton = (
    <ActionButton
      variant="destructive"
      size="md"
      key="confirm"
      Element="button"
      type="button"
      onClick={onConfirm}
      aria-label={confirmButtonText}
      disabled={confirmDisabled}
      iconStart={{ icon: confirmIcon }}
      data-testid="delete-confirmation"
    >
      {confirmButtonText}
    </ActionButton>
  )
  const orderedButtons =
    platform() === 'windows'
      ? [confirmButton, cancelButton]
      : [cancelButton, confirmButton]

  return (
    <Dialog
      open={true}
      initialFocus={dismissButtonRef}
      onClose={onDismiss}
      className="relative z-50"
    >
      <div className="fixed inset-0 grid bg-chalkboard-110/80 place-content-center">
        <Dialog.Panel className="max-w-2xl p-4 border rounded bg-chalkboard-10 dark:bg-chalkboard-100 border-destroy-80">
          <Dialog.Title as="h2" className="mb-4 text-2xl font-bold">
            {title}
          </Dialog.Title>
          <Dialog.Description as="div">{children}</Dialog.Description>

          <div className="flex justify-end gap-2">{orderedButtons}</div>
        </Dialog.Panel>
      </div>
    </Dialog>
  )
}
