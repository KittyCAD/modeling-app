import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { CustomIcon } from '@src/components/CustomIcon'
import { ActionButton } from '@src/components/ActionButton'
import Tooltip from '@src/components/Tooltip'
import { reportRejection } from '@src/lib/trap'
import { switchWorkspace } from '@src/lib/workspaces/workspaceSwitch'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'

export function FactoryShortcut() {
  useSignals()
  const selection = useApp().registry.optional(workspaceTabsService)?.selection
  const current = selection?.value
  const target = current?.options.find((item) => item.id === 'manufacture')
  if (!selection || !target || current?.workspace.id === target.id) return null
  return (
    <ActionButton
      Element="button"
      variant="ghost"
      size="sm"
      type="button"
      className="shrink-0 self-center max-lg:w-7"
      aria-label="Open Manufacture workspace"
      onClick={() =>
        void switchWorkspace(selection, target.id).catch(reportRejection)
      }
    >
      <CustomIcon name="clipboardCheckmark" aria-hidden />
      <span className="hidden lg:inline">Manufacture</span>
      <Tooltip position="top-right">Open Manufacture workspace</Tooltip>
    </ActionButton>
  )
}
