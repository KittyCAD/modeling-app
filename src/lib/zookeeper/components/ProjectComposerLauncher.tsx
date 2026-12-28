import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { leaves, revealArea } from '@src/lib/workspaces/layout'
import { Dialog } from '@headlessui/react'
import {
  lazy,
  Suspense,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { discardDictation } from '@src/lib/zookeeper/components/ComposerDictation'
import {
  composerLauncherService,
  homeComposerPrompts,
} from '@src/lib/zookeeper/registry/composer'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'

const Composer = lazy(() =>
  import('@src/lib/zookeeper/components/ProjectZookeeper').then(
    ({ ProjectZookeeperPane }) => ({ default: ProjectZookeeperPane })
  )
)

export function ProjectComposerLauncher({ children }: { children: ReactNode }) {
  useSignals()
  const { registry } = useApp()
  const launch = registry.optional(composerLauncherService)
  const sessions = registry.optional(homeComposerPrompts)
  const chat = useContext(ProjectZookeeperContext)
  const host = useRef<HTMLDivElement>(null)
  const tabs = registry.optional(workspaceTabsService)
  const [open, setOpen] = useState(false)

  useLayoutEffect(() => {
    if (open) return sessions?.attachDialog()
  }, [open, sessions])

  function close() {
    discardDictation()
    setOpen(false)
  }

  useLayoutEffect(
    () =>
      launch?.attach(() => {
        const project = chat?.opening.project.peek()
        if (
          !chat ||
          chat.opening.signal.aborted ||
          !project?.metadata.readWriteAccess ||
          !chat.auth.peek()?.isLoggedIn.peek() ||
          chat.controller.peek()?.projectPath !== project.contents.path
        )
          return false
        const field = [
          ...(host.current?.querySelectorAll<HTMLTextAreaElement>(
            'textarea[data-zookeeper-composer]'
          ) ?? []),
        ].find((input) => input.checkVisibility({ visibilityProperty: true }))
        if (field) {
          field.focus()
          return document.activeElement === field
        }
        const active = tabs?.selection.peek()?.arrangement
        if (!active || !leaves(active.get()).some((a) => a.areaId === 'ttc')) {
          setOpen(true)
          return true
        }
        active.set(revealArea(active.get(), 'ttc'))
        const focus = () => {
          const input = host.current?.querySelector<HTMLTextAreaElement>(
            'textarea[data-zookeeper-composer]'
          )
          if (input?.checkVisibility({ visibilityProperty: true })) {
            input.focus()
            observer.disconnect()
          }
        }
        const observer = new MutationObserver(focus)
        if (host.current)
          observer.observe(host.current, { childList: true, subtree: true })
        focus()
        // zds-performance-exception: resource-cleanup -- Release the observer if the prompt never mounts.
        setTimeout(() => observer.disconnect(), 5000)
        return true
      }),
    [chat, launch, tabs]
  )

  return (
    <>
      <div ref={host} className="contents">
        {children}
      </div>
      <Dialog
        open={open}
        onClose={close}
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
                onClick={close}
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
              <Composer autoFocus onCommand={close} />
            </Suspense>
          </Dialog.Panel>
        </div>
      </Dialog>
    </>
  )
}
