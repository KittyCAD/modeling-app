import { Dialog } from '@headlessui/react'
import {
  lazy,
  Suspense,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { composerLauncherService } from '@src/lib/zookeeper/registry/composer'

const Composer = lazy(() =>
  import('@src/lib/zookeeper/components/ProjectZookeeper').then(
    ({ ProjectZookeeperPane }) => ({ default: ProjectZookeeperPane })
  )
)

export function ProjectComposerLauncher({ children }: { children: ReactNode }) {
  useSignals()
  const { registry } = useApp()
  const launch = registry.optional(composerLauncherService)
  const host = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)

  useLayoutEffect(
    () =>
      launch?.attach(() => {
        const field = [
          ...(host.current?.querySelectorAll<HTMLTextAreaElement>(
            'textarea[data-zookeeper-composer]'
          ) ?? []),
        ].find((input) => input.checkVisibility({ visibilityProperty: true }))
        if (field) field.focus()
        else setOpen(true)
      }),
    [launch]
  )

  return (
    <>
      <div ref={host} className="contents">
        {children}
      </div>
      <Dialog
        open={open}
        onClose={setOpen}
        className="fixed inset-0 z-30 overflow-y-auto"
      >
        <div className="fixed inset-0 bg-black/40" aria-hidden="true" />
        <div className="flex min-h-full items-start justify-center p-4 pt-[12vh]">
          <Dialog.Panel className="relative flex max-h-[78vh] w-full max-w-xl min-w-0 flex-col overflow-hidden rounded-lg border b-4 bg-default shadow-xl">
            <div className="flex shrink-0 items-center justify-between border-0 border-b b-4 px-3 py-1">
              <Dialog.Title className="text-sm font-medium">
                Composer
              </Dialog.Title>
              <button
                type="button"
                aria-label="Close Composer"
                className="rounded border-0 bg-transparent p-1 hover:bg-2"
                onClick={() => setOpen(false)}
              >
                <span aria-hidden="true">
                  <CustomIcon name="close" className="h-4 w-4" />
                </span>
              </button>
            </div>
            <Suspense
              fallback={
                <p role="status" className="p-3">
                  Opening Composer...
                </p>
              }
            >
              <Composer autoFocus onCommand={() => setOpen(false)} />
            </Suspense>
          </Dialog.Panel>
        </div>
      </Dialog>
    </>
  )
}
