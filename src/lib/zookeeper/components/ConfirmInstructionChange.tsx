import { Dialog } from '@headlessui/react'
import { create, type InstanceProps } from 'react-modal-promise'

type Props = InstanceProps<boolean> & {
  text: string
  mode: 'append' | 'replace'
}

const review = create<Props, boolean>(function ConfirmInstructionChange({
  isOpen,
  onResolve,
  text,
  mode,
}) {
  return (
    <Dialog
      open={isOpen}
      onClose={() => onResolve(false)}
      className="fixed inset-0 z-50"
    >
      <div className="fixed inset-0 bg-black/40" aria-hidden="true" />
      <div className="fixed inset-0 flex items-center justify-center p-4">
        <Dialog.Panel className="flex max-h-full w-full min-w-0 max-w-xl flex-col gap-3 rounded-lg border b-4 bg-default p-4 text-sm text-default shadow-xl">
          <Dialog.Title className="text-base font-semibold">
            Review personal instructions
          </Dialog.Title>
          <Dialog.Description className="text-2">
            {mode === 'append'
              ? 'Zookeeper will append these instructions to the default prompt.'
              : 'These instructions will replace the default prompt.'}{' '}
            Saving updates your personal instructions for all projects on this
            device. They will be sent with each message and may be stored with
            the conversation.
          </Dialog.Description>
          <textarea
            aria-label="Proposed personal instructions"
            readOnly
            rows={Math.min(16, Math.max(4, text.split('\n').length))}
            value={text}
            className="min-h-0 w-full resize-none overflow-y-auto whitespace-pre-wrap break-words rounded-md border-0 bg-2 p-3 font-mono text-xs leading-relaxed"
          />
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              className="rounded-md border b-4 bg-default px-3 py-1.5 hover:bg-2"
              onClick={() => onResolve(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="rounded-md border-0 bg-primary px-3 py-1.5 text-white"
              onClick={() => onResolve(true)}
            >
              Save instructions
            </button>
          </div>
        </Dialog.Panel>
      </div>
    </Dialog>
  )
})

export function confirmInstructionChange(
  text: string,
  mode: 'append' | 'replace'
) {
  return review({ text, mode })
}
