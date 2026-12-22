import { Toaster } from 'react-hot-toast'
import { AppToast } from '@src/components/AppToast'

export function AppToaster() {
  return (
    <Toaster
      position="bottom-center"
      containerClassName="app-toaster"
      toastOptions={{
        style: {
          maxInlineSize: 'min(480px, 100%)',
        },
        success: {
          duration: 1500,
        },
      }}
    >
      {(toast) => <AppToast toast={toast} />}
    </Toaster>
  )
}
