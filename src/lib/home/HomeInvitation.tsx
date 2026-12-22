import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { homeInvitation } from '@src/lib/home/registry/contract'
import { hasHomeComposer } from '@src/lib/home/workspace'
import { reportRejection } from '@src/lib/trap'
import { libraryView } from '@src/lib/workspaces/presets'
import {
  workspaceAreasFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { useId } from 'react'

export default function HomeInvitation() {
  useSignals()
  const { registry } = useApp()
  const titleId = useId()
  const selection = registry.optional(workspaceTabsService)?.selection.value
  if (
    selection?.workspace.id !== libraryView.id ||
    !selection.options.some((option) => option.id === 'home.dashboard') ||
    !hasHomeComposer(registry.observe(workspaceAreasFacet).value)
  )
    return null

  return (
    <div className="relative mb-2 flex flex-col [container-type:inline-size] gap-1.5 rounded-lg border border-solid border-primary bg-primary/5 px-3.5 py-3 text-[13px] leading-5 text-default hover:bg-primary/10">
      <span id={titleId} className="text-sm font-semibold">
        <span className="mr-1.5 font-bold text-link">NEW</span>
        Meet the new Zoo Home
      </span>
      <span>
        Start a chat, open a design, or get a manufacturing quote in one place.
      </span>
      <ActionButton
        Element="button"
        type="button"
        variant="accent"
        aria-describedby={titleId}
        className="mt-1 w-full px-1 py-1 text-[clamp(0.75rem,8cqi,0.875rem)] after:absolute after:inset-0"
        onClick={() =>
          void registry
            .required(homeInvitation)
            .tryHome(selection)
            .catch(reportRejection)
        }
      >
        Try the new layout
        <CustomIcon name="arrowRight" aria-hidden />
      </ActionButton>
    </div>
  )
}
