import { Dialog } from '@headlessui/react'
import { ActionButton } from '@src/components/ActionButton'
import openWindow from '@src/lib/openWindow'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import { useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { create, type InstanceProps } from 'react-modal-promise'

type Choice = 'cancel' | 'confirm' | 'remember'
type Props = InstanceProps<Choice> & { fileName?: string }

const confirm = create<Props, Choice>(function ConfirmStepConversion({
  isOpen,
  onResolve,
  fileName,
}) {
  const cancelButton = useRef<HTMLButtonElement>(null)
  const [remember, setRemember] = useState(false)
  const cancel = () => onResolve('cancel')
  return (
    <Dialog
      open={isOpen}
      onClose={cancel}
      initialFocus={cancelButton}
      className="fixed inset-0 z-50"
    >
      <div aria-hidden="true" className="fixed inset-0 bg-black/40" />
      <div className="fixed inset-0 flex items-center justify-center p-4">
        <Dialog.Panel
          className="studio-dialog flex max-h-full w-full max-w-md flex-col gap-3 overflow-auto p-5 text-sm text-default"
          onKeyDownCapture={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              cancel()
            }
          }}
        >
          <Dialog.Title className="text-base font-semibold">
            {fileName
              ? 'Convert STEP to KCL?'
              : 'Upgrade to convert STEP files'}
          </Dialog.Title>
          <Dialog.Description className="leading-relaxed text-2 [overflow-wrap:anywhere]">
            {fileName ? (
              <>
                This will send{' '}
                <strong className="text-default">{fileName}</strong> and a
                reconstruction prompt to Zookeeper. The conversion uses
                Zookeeper reasoning time under your plan.
              </>
            ) : (
              'Zookeeper can turn STEP files into editable KCL. This feature is not included in the Free plan.'
            )}
          </Dialog.Description>
          {fileName && (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={remember}
                onChange={(event) => setRemember(event.target.checked)}
              />
              Don't show this message again
            </label>
          )}
          <div className="mt-1 flex justify-end gap-2">
            <ActionButton
              Element="button"
              type="button"
              variant="secondary"
              ref={cancelButton}
              onClick={cancel}
            >
              Cancel
            </ActionButton>
            <ActionButton
              Element="button"
              type="button"
              variant="primary"
              onClick={() => onResolve(remember ? 'remember' : 'confirm')}
            >
              {fileName ? 'Continue' : 'View plans'}
            </ActionButton>
          </div>
        </Dialog.Panel>
      </div>
    </Dialog>
  )
})

export async function suggestStepUpgrade() {
  if ((await confirm({})) === 'confirm')
    await openWindow(withSiteBaseURL('/zoo-pricing'))
}

const preferenceKey = (id: string) =>
  `zds.zookeeper.user.${id}.skipStepConversionWarning`

export async function confirmStepConversion(
  fileName: string,
  accountId: string
): Promise<Choice> {
  try {
    if (localStorage.getItem(preferenceKey(accountId)) === 'true')
      return 'confirm'
  } catch {
    // Always ask when the saved preference is unavailable.
  }
  return confirm({ fileName })
}

export function rememberStepConversion(accountId: string) {
  try {
    localStorage.setItem(preferenceKey(accountId), 'true')
  } catch {
    toast.error('Could not save your STEP conversion preference.')
  }
}
