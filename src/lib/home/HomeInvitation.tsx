import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { hasHomeComposer } from '@src/lib/home/workspace'
import { reportRejection } from '@src/lib/trap'
import { libraryView } from '@src/lib/workspaces/presets'
import {
  workspaceAreasFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'

export default function HomeInvitation() {
  useSignals()
  const { registry } = useApp()
  const selection = registry.optional(workspaceTabsService)?.selection.value
  if (
    selection?.workspace.id !== libraryView.id ||
    !selection.options.some((option) => option.id === 'home.dashboard') ||
    !hasHomeComposer(registry.observe(workspaceAreasFacet).value)
  )
    return null

  return (
    <button
      type="button"
      className="m-0 mb-2 flex flex-col items-start gap-1.5 rounded-lg border border-solid border-primary dark:border-primary bg-primary/5 px-3.5 py-3 text-left text-[13px] leading-5 text-default hover:border-primary hover:bg-primary/10 dark:hover:border-primary focus-visible:outline-2 focus-visible:outline-primary"
      onClick={() =>
        void Promise.resolve(selection.select('home.dashboard')).catch(
          reportRejection
        )
      }
    >
      <span className="text-sm font-semibold">
        <span className="mr-1.5 font-bold text-link">NEW</span>
        Meet the new Zoo Home
      </span>
      <span>
        Start a chat, open a design, or get a manufacturing quote in one place.
      </span>
      <span className="flex items-center gap-1.5 font-semibold text-primary">
        Try Home
        <CustomIcon name="arrowRight" className="h-4 w-4" aria-hidden />
      </span>
    </button>
  )
}
