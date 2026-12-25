import type { Toast } from 'react-hot-toast'

/** Give a rich notification a text equivalent for screen readers and Activity. */
export function notificationSummary(
  message: string
): Toast['ariaProps'] & { 'aria-label': string } {
  return { role: 'status', 'aria-live': 'polite', 'aria-label': message }
}
