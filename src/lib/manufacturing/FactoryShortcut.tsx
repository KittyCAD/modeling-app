import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { CustomIcon } from '@src/components/CustomIcon'
import { ActionButton } from '@src/components/ActionButton'
import Tooltip from '@src/components/Tooltip'
import { reportRejection } from '@src/lib/trap'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'

export function FactoryShortcut() {
  useSignals()
  const selection =
    useApp().registry.optional(workspaceTabsService)?.selection.value
  const target = selection?.options.find(
    (item) => item.id === 'manufacture-kcl'
  )
  if (!selection || !target || selection.workspace?.id === target.id)
    return null
  return (
    <ActionButton
      Element="button"
      variant="ghost"
      size="sm"
      type="button"
      className="shrink-0 self-center max-lg:w-7"
      aria-label="Open Manufacture workspace"
      onClick={() =>
        void Promise.resolve(selection.select(target.id)).catch(reportRejection)
      }
    >
      <CustomIcon name="clipboardCheckmark" aria-hidden />
      <span className="hidden lg:inline">Manufacture</span>
      <Tooltip position="top-right">Open Manufacture workspace</Tooltip>
    </ActionButton>
  )
}
