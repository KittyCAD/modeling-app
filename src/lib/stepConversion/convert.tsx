import { CONVERT_TO_KCL_LABEL } from '@src/lib/constants'
import { payments } from '@kittycad/lib'
import { isStepFile, STEP_FILE_EXTENSIONS } from '@src/lib/fileExtensions'
import { createKCClient, kcCall } from '@src/lib/kcClient'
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
              ? `${CONVERT_TO_KCL_LABEL}?`
              : 'Upgrade to convert STEP files to KCL'}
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

async function confirmStepConversion(
  fileName: string,
  key: string
): Promise<Choice> {
  try {
    if (localStorage.getItem(key) === 'true') return 'confirm'
  } catch {
    // Always ask when the saved preference is unavailable.
  }
  return confirm({ fileName })
}

function rememberStepConversion(key: string) {
  try {
    localStorage.setItem(key, 'true')
  } catch {
    toast.error('Could not save your STEP conversion preference.')
  }
}

// Match Zookeeper's execution_plan_enabled, including Enterprise Free.
const stepPlans = new Set(['pro', 'team', 'enterprise', 'enterprise-free'])

export type StepSource = {
  name: string
  read: () => Promise<Uint8Array>
}

export type Conversion = {
  signal?: AbortSignal
  isCurrent: () => boolean
  preparing: (name: string, signal: AbortSignal) => void
  start: (text: string, file: File) => Promise<boolean>
}

function chooseWebStep() {
  return new Promise<File | undefined>((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = STEP_FILE_EXTENSIONS.map((ext) => '.' + ext).join(',')
    input.onchange = () => resolve(input.files?.[0])
    input.oncancel = () => resolve(undefined)
    input.click()
  })
}

async function chooseDesktopStep(electron: NonNullable<Window['electron']>) {
  const { canceled, filePaths } = await electron.open({
    properties: ['openFile'],
    filters: [{ name: 'STEP', extensions: [...STEP_FILE_EXTENSIONS] }],
  })
  if (canceled || !filePaths[0]) return
  const path = filePaths[0]
  return {
    name: electron.path.basename(path),
    read: () => electron.readFile(path),
  }
}

export function createStepConverter(
  account: () =>
    | { accountId: string; environment: string; token: string }
    | undefined,
  lifetime: AbortSignal
) {
  let converting = false
  async function convert(
    { signal, isCurrent, start, preparing }: Conversion,
    selected?: StepSource
  ) {
    const electron = window.electron
    const session = account()
    if (!session)
      return Promise.reject(new Error('Sign in to convert STEP files.'))
    const { accountId, environment, token } = session
    const key = `zds.zookeeper.${environment}.${accountId}.skipStepConversionWarning`
    const isCurrentConversion = () => {
      const current = account()
      return (
        !lifetime.aborted &&
        isCurrent() &&
        current?.accountId === accountId &&
        current.environment === environment &&
        current.token === token
      )
    }
    if (!isCurrentConversion()) return
    // Browsers need the original user gesture to open the picker.
    let source: File | StepSource | undefined = selected
    if (!source && !electron) {
      source = await chooseWebStep()
      if (!source || !isCurrentConversion()) return
    }
    const client = createKCClient(token, undefined, {
      signal: signal ? AbortSignal.any([signal, lifetime]) : lifetime,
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
        new Error(
          `Could not verify your plan. Try "${CONVERT_TO_KCL_LABEL}" again.`
        )
      )
    if (!source && electron) source = await chooseDesktopStep(electron)
    if (!source || !isCurrentConversion()) return
    const { name } = source
    if (!isStepFile(name))
      return Promise.reject(new Error('Choose a STEP or STP file.'))
    const choice = await confirmStepConversion(name, key)
    if (
      !isCurrentConversion() ||
      (choice !== 'confirm' && choice !== 'remember')
    )
      return
    const reading = new AbortController()
    const signals = [lifetime, reading.signal]
    if (signal) signals.push(signal)
    preparing(name, AbortSignal.any(signals))
    try {
      const contents =
        source instanceof File ? source : new Uint8Array(await source.read())
      if (!isCurrentConversion()) return
      const accepted = await start(
        'Reconstruct the attached STEP file as editable, parametric KCL. Preserve existing work.',
        new File([contents], name, { type: 'model/step' })
      )
      if (accepted && choice === 'remember') rememberStepConversion(key)
    } finally {
      reading.abort()
    }
  }

  return (current: Conversion, selected?: StepSource) => {
    if (converting) return
    converting = true
    void convert(current, selected)
      .finally(() => {
        converting = false
      })
      .catch(trap)
  }
}
