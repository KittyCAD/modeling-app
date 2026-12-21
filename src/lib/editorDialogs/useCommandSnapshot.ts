import { useCallback, useSyncExternalStore } from 'react'
import type { CommandSource, CommandTarget } from '@src/lib/commandTypes'

/** Read the invocation's original target, even after focus leaves its Area. */
export function useCommandSnapshot<T extends CommandSource>(
  target: CommandTarget<T> | undefined
) {
  const subscribe = useCallback(
    (notify: () => void) => {
      const subscription = target?.subscribe(notify)
      return () => subscription?.unsubscribe()
    },
    [target]
  )
  return useSyncExternalStore(subscribe, () => target?.getSnapshot())
}
