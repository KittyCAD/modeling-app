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
          iconTheme: {
            primary: 'oklch(89% 0.16 143.4deg)',
            secondary: 'oklch(48.62% 0.1654 142.5deg)',
          },
          duration: 1500,
        },
      }}
    >
      {(toast) => <AppToast toast={toast} />}
    </Toaster>
  )
}
