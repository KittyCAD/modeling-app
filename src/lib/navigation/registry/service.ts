import { signal } from '@preact/signals-core'
import { entryFor, type Entry, type Navigate } from '@src/lib/navigation/entry'
import { selectionFor, selectionEntry } from '@src/lib/navigation/selection'
import type { RouterRegistryService } from '@src/lib/navigation/registry/contract'

/** One selection per app. Until a host connects, navigation stays in memory. */
export function createNavigationService(
  initial: Entry = {
    pathname: '/',
    search: '',
    hash: '',
    state: null,
    key: 'default',
  }
): RouterRegistryService {
  const selection = signal(selectionFor(initial))
  const isReady = signal(false)
  let active: Navigate | undefined
  let cancel: RouterRegistryService['cancelPending'] | undefined
  function commit(entry: Entry) {
    selection.value = selectionFor(entry)
  }
  return {
    selection,
    isReady,
    commit,
    navigate(to, options) {
      if (active)
        return typeof to === 'number' ? active(to) : active(to, options)
      if (typeof to !== 'number') {
        if (options?.canCommit && !options.canCommit()) {
          options.onCancel?.()
          return
        }
        commit(entryFor(to, selectionEntry(selection.peek()), options?.state))
        options?.onCommit?.()
      }
    },
    cancelPending(matches) {
      cancel?.(matches)
    },
    connect(navigate, cancelPending) {
      cancel = cancelPending
      active = navigate
      isReady.value = true
      return () => {
        if (active === navigate) {
          cancel = undefined
          active = undefined
          isReady.value = false
        }
      }
    },
  }
}
