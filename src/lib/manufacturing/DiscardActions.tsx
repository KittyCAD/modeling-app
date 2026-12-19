import { ActionButton } from '@src/components/ActionButton'
import { Dialog } from '@headlessui/react'
import { create, type InstanceProps } from 'react-modal-promise'

export const discardQuestion =
  'Discard your unfinished manufacturing submission?'

type Confirmation = InstanceProps<boolean> & {
  source?: string
  project?: string
  switching?: boolean
}

export const confirmDiscard = create<Confirmation, boolean>(
  function ConfirmDiscard({ isOpen, onResolve, source, project, switching }) {
    const keep = () => onResolve(false)
    return (
      <Dialog open={isOpen} onClose={keep} className="fixed inset-0 z-50">
        <div aria-hidden="true" className="fixed inset-0 bg-black/40" />
        <div className="fixed inset-0 flex items-center justify-center p-4">
          <Dialog.Panel className="flex max-h-full w-full min-w-0 max-w-md flex-col gap-3 overflow-auto rounded-lg border b-4 bg-default p-4 text-sm text-default shadow-xl [overflow-wrap:anywhere]">
            <Dialog.Title className="text-base font-semibold">
              {discardQuestion}
            </Dialog.Title>
            <Dialog.Description>
              {source && (
                <>
                  Your unfinished submission is for <strong>{source}</strong>.{' '}
                </>
              )}
              {switching
                ? 'Switching projects will discard your unsaved submission details'
                : 'Discard it to start a new job'}
              {!switching && project && (
                <>
                  {' '}
                  in <strong>{project}</strong>
                </>
              )}
              . Your project files and submitted jobs won’t change.
            </Dialog.Description>
            <div className="flex flex-wrap justify-end gap-2">
              <DiscardActions keep={keep} discard={() => onResolve(true)} />
            </div>
          </Dialog.Panel>
        </div>
      </Dialog>
    )
  }
)

export function DiscardActions({
  disabled,
  keep,
  discard,
}: {
  disabled?: boolean
  keep: () => void
  discard: () => void
}) {
  // Keep the destructive action out of the form's implicit Enter submission.
  return (
    <>
      <ActionButton
        Element="button"
        type="button"
        variant="secondary"
        autoFocus
        disabled={disabled}
        onClick={keep}
      >
        Go back
      </ActionButton>
      <ActionButton
        Element="button"
        type="button"
        variant="destructive"
        disabled={disabled}
        onClick={(event) => {
          if (event.detail < 2) discard()
        }}
      >
        Discard and continue
      </ActionButton>
    </>
  )
}
