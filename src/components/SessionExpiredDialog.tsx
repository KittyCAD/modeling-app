import { Dialog } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { useRef } from 'react'
import { readBrowserApiSubdomain } from '@src/env'
import { useApp } from '@src/lib/boot'
import { openExternalBrowserIfDesktop } from '@src/lib/openWindow'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import type { AuthRegistryService } from '@src/lib/auth/registry/contract'
import { useAuthEntry } from '@src/lib/navigation/routeInputs'

type SessionExpiredDialogHostContentProps = {
  auth: AuthRegistryService
}

export function SessionExpiredDialogHost() {
  const { auth } = useApp()

  return <SessionExpiredDialogHostContent auth={auth} />
}

export function SessionExpiredDialogHostContent({
  auth,
}: SessionExpiredDialogHostContentProps) {
  useSignals()
  const signInButton = useRef<HTMLButtonElement>(null)
  const entry = useAuthEntry()
  const authState = auth.useAuthState()
  const open =
    Boolean(auth.sessionExpiredNotice.value) &&
    authState.matches('sessionExpired')

  if (!open) {
    return null
  }

  function signInAgain() {
    auth.clearSessionExpiredNotice()
    auth.send({ type: 'Acknowledge session expired' })

    if (window.electron || readBrowserApiSubdomain()) {
      void entry.signIn(!!window.electron)
      return
    }
    entry.leaveForSignIn()
  }

  return (
    <Dialog
      open
      onClose={() => {}}
      initialFocus={signInButton}
      className="fixed inset-0 z-50 overflow-y-auto bg-black/40 backdrop-blur-sm"
    >
      <div className="flex min-h-full items-center justify-center p-4">
        <Dialog.Panel
          className="studio-dialog w-full min-w-0 max-w-md p-5 text-sm text-default sm:p-6 [overflow-wrap:anywhere]"
          data-testid="session-expired-dialog"
        >
          <Dialog.Title as="h2" className="text-lg font-medium tracking-tight">
            Session expired
          </Dialog.Title>
          <Dialog.Description className="mt-2 text-balance text-2">
            Sign in again to resume cloud sync and reconnect to the modeling
            stream.
          </Dialog.Description>
          <p className="mt-2 text-2">
            If this keeps happening,{' '}
            <a
              href={withSiteBaseURL('/account')}
              onClick={openExternalBrowserIfDesktop()}
              target="_blank"
              rel="noreferrer"
              className="text-link underline underline-offset-2"
            >
              check your account standing
            </a>
            .
          </p>
          <div className="mt-5 flex justify-end">
            <ActionButton
              ref={signInButton}
              Element="button"
              type="button"
              variant="accent"
              className="flex-auto sm:flex-none"
              onClick={signInAgain}
              data-testid="session-expired-sign-in-button"
            >
              Sign in again
            </ActionButton>
          </div>
        </Dialog.Panel>
      </div>
    </Dialog>
  )
}
