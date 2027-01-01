import { useSyncExternalStore } from 'react'

// Studio resolves explicit settings and system changes onto the same theme
// class. WebGL does not inherit CSS, so repaint it on either kind of change.
function listen(update: () => void) {
  const observer = new MutationObserver(update)
  observer.observe(document.body, {
    attributes: true,
    attributeFilter: ['class'],
  })
  return () => observer.disconnect()
}

const isDark = () => document.body.classList.contains('dark')
export const useStudioDark = () =>
  useSyncExternalStore(listen, isDark, () => false)
