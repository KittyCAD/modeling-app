import { payments } from '@kittycad/lib'
import { isStepFile } from '@src/lib/fileExtensions'
import { createKCClient, kcCall } from '@src/lib/kcClient'
import type { AuthRegistryService } from '@src/lib/auth/registry/contract'
import { isErr, trap } from '@src/lib/trap'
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

async function suggestStepUpgrade() {
  if ((await confirm({})) === 'confirm')
    await openWindow(withSiteBaseURL('/zoo-pricing'))
}

const preferenceKey = (id: string) =>
  `zds.zookeeper.user.${id}.skipStepConversionWarning`

async function confirmStepConversion(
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

function rememberStepConversion(accountId: string) {
  try {
    localStorage.setItem(preferenceKey(accountId), 'true')
  } catch {
    toast.error('Could not save your STEP conversion preference.')
  }
}

// Match Zookeeper's execution_plan_enabled, including Enterprise Free.
const stepPlans = new Set(['pro', 'team', 'enterprise', 'enterprise-free'])

type Conversion = {
  signal?: AbortSignal
  isCurrent: () => boolean
  start: (text: string, file: File) => Promise<boolean>
}

export function useStepConversion(auth: () => AuthRegistryService | undefined) {
  const converting = useRef(false)
  async function convert({ signal, isCurrent, start }: Conversion) {
    const electron = window.electron
    if (!electron) return
    const accountId = auth()?.user.peek()?.id
    const token = auth()?.token.peek()
    if (!accountId || !token)
      return Promise.reject(new Error('Sign in to convert STEP files.'))
    const isCurrentConversion = () =>
      isCurrent() &&
      auth()?.user.peek()?.id === accountId &&
      auth()?.token.peek() === token
    const client = createKCClient(token, undefined, {
      signal,
      cache: 'no-store',
    })
    const subscription = await kcCall(() =>
      payments.get_user_subscription({ client })
    )
    if (!isCurrentConversion()) return
    const plan = isErr(subscription)
      ? undefined
      : subscription?.modeling_app?.name
    if (plan === 'free') return suggestStepUpgrade()
    if (!plan || !stepPlans.has(plan))
      return Promise.reject(
        new Error('Could not verify your plan. Try File > Convert again.')
      )
    const { canceled, filePaths } = await electron.open({
      properties: ['openFile'],
      filters: [{ name: 'STEP', extensions: ['step', 'stp'] }],
    })
    if (canceled || !filePaths[0] || !isCurrentConversion()) return
    const path = filePaths[0]
    const name = electron.path.basename(path)
    if (!isStepFile(name))
      return Promise.reject(new Error('Choose a STEP or STP file.'))
    const choice = await confirmStepConversion(name, accountId)
    if (
      !isCurrentConversion() ||
      (choice !== 'confirm' && choice !== 'remember')
    )
      return
    const bytes = await electron.readFile(path)
    if (!isCurrentConversion()) return
    const accepted = await start(
      'Reconstruct the attached STEP file as editable, parametric KCL. Preserve existing work.',
      new File([new Uint8Array(bytes)], name, { type: 'model/step' })
    )
    if (accepted && choice === 'remember') rememberStepConversion(accountId)
  }

  return (target: Conversion) => {
    if (converting.current) return
    converting.current = true
    void convert(target)
      .finally(() => {
        converting.current = false
      })
      .catch(trap)
  }
}
