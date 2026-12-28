import { reportRejection } from '@src/lib/trap'

/** The router can finish before the destination mounts. Limit the snapshot
 * wait without shortening navigation or hiding its failure from callers. */
export async function navigateWithTransition(
  type: string,
  navigate: () => void | Promise<void>,
  watch: (arrived: (ready: boolean) => void) => () => void,
  stillCurrent = () => true
) {
  const ready = Promise.withResolvers<boolean>()
  const stop = watch(ready.resolve)
  let navigation: Promise<void> | undefined
  try {
    const transition = document.startViewTransition({
      types: [type],
      async update() {
        // zds-performance-exception: render-observation -- Skip the snapshot if the destination never mounts. Navigation starts immediately.
        const timeout = setTimeout(() => ready.resolve(false), 150)
        try {
          navigation = Promise.resolve().then(navigate)
          void navigation.catch(() => ready.resolve(false))
          if (!(await ready.promise) || !stillCurrent())
            transition.skipTransition()
        } finally {
          clearTimeout(timeout)
        }
      },
    })
    // Skipping a slow snapshot rejects ready even when navigation succeeds.
    void transition.ready.catch((error: unknown) => {
      if (!(error instanceof DOMException && error.name === 'AbortError'))
        reportRejection(error)
    })
    await transition.updateCallbackDone
  } finally {
    stop()
  }
  return navigation
}
