import toast from 'react-hot-toast'
import type { Presenter } from '@src/lib/notifications/notifications'

// The legacy store observer must not record a service result a second time.
const prefix = 'zds.notifications.'
export const isPublishedToast = (id: string) => id.startsWith(prefix)

export const toastPresenter: Presenter = {
  show(id, kind, message) {
    const show = kind === 'info' ? toast : toast[kind]
    show(message, { id: prefix + id })
  },
  dismiss(id) {
    toast.dismiss(prefix + id)
  },
}
