import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { homeInvitation } from '@src/lib/home/registry/contract'
import { hasHomeComposer } from '@src/lib/workspaces/startup'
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
          void Promise.resolve(
            registry.required(homeInvitation).tryHome(selection)
          ).catch(reportRejection)
        }
      >
        Try the new layout
        <CustomIcon name="arrowRight" aria-hidden />
      </ActionButton>
    </div>
  )
}

export function StartupPrompt() {
  useSignals()
  const { registry } = useApp()
  const prompt = registry.optional(homeInvitation)?.prompt.value
  if (!prompt) return null
  return (
    <section
      aria-label="Startup workspace"
      className="app-toast absolute inset-x-3 top-3 z-40 mx-auto flex w-fit max-w-[calc(100%-1.5rem)] flex-wrap gap-x-4 gap-y-2 pl-4"
    >
      <span role="status" className="text-sm font-medium">
        Make Home your startup workspace?
      </span>
      <div className="ml-auto flex items-center gap-2">
        <ActionButton
          Element="button"
          variant="ghost"
          size="sm"
          onClick={prompt.dismiss}
        >
          Not now
        </ActionButton>
        <ActionButton
          Element="button"
          variant="accent"
          size="sm"
          onClick={prompt.makeDefault}
        >
          Make default
        </ActionButton>
        <ActionButton
          Element="button"
          variant="ghost"
          size="sm"
          iconOnly
          iconStart={{ icon: 'close' }}
          aria-label="Dismiss startup workspace prompt"
          onClick={prompt.dismiss}
        />
      </div>
    </section>
  )
}
