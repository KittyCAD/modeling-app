import { Dialog } from '@headlessui/react'
import { ActionButton } from '@src/components/ActionButton'
import { create, type InstanceProps } from 'react-modal-promise'

type Props = InstanceProps<boolean> & { fileName: string }

const confirm = create<Props, boolean>(function ConfirmStepConversion({
  isOpen,
  onResolve,
  fileName,
}) {
  const cancel = () => onResolve(false)
  return (
    <Dialog open={isOpen} onClose={cancel} className="fixed inset-0 z-50">
      <div aria-hidden="true" className="fixed inset-0 bg-black/40" />
      <div className="fixed inset-0 flex items-center justify-center p-4">
        <Dialog.Panel className="studio-dialog flex max-h-full w-full max-w-md flex-col gap-3 overflow-auto p-5 text-sm text-default">
          <Dialog.Title className="text-base font-semibold">
            Convert STEP to KCL?
          </Dialog.Title>
          <Dialog.Description className="leading-relaxed text-2 [overflow-wrap:anywhere]">
            This will send <strong className="text-default">{fileName}</strong>{' '}
            and a reconstruction prompt to ZooKeeper. The conversion uses
            ZooKeeper reasoning time under your plan.
          </Dialog.Description>
          <div className="mt-1 flex justify-end gap-2">
            <ActionButton
              Element="button"
              type="button"
              variant="secondary"
              autoFocus
              onClick={cancel}
            >
              Cancel
            </ActionButton>
            <ActionButton
              Element="button"
              type="button"
              variant="primary"
              onClick={() => onResolve(true)}
            >
              Continue
            </ActionButton>
          </div>
        </Dialog.Panel>
      </div>
    </Dialog>
  )
})

export function confirmStepConversion(fileName: string) {
  return confirm({ fileName })
}
