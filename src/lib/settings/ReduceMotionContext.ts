import {
  createContext,
  useCallback,
  useContext,
  useState,
  useSyncExternalStore,
} from 'react'

// The saved preference is unknown until the initial settings read finishes.
export const ReduceMotionContext = createContext<boolean | null>(false)

export function useReducedMotion() {
  const preference = useContext(ReduceMotionContext)
  const [media] = useState(() =>
    window.matchMedia?.('(prefers-reduced-motion: reduce)')
  )
  const subscribe = useCallback(
    (notify: () => void) => {
      media?.addEventListener('change', notify)
      return () => media?.removeEventListener('change', notify)
    },
    [media]
  )
  const system = useSyncExternalStore(subscribe, () => media?.matches ?? false)
  return preference !== false || system
}
