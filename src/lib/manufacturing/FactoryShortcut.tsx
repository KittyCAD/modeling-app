import { useContext } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import { ActionButton } from '@src/components/ActionButton'
import Tooltip from '@src/components/Tooltip'
import { reportRejection } from '@src/lib/trap'
import { WorkspaceSelectionContext } from '@src/lib/workspaces/WorkspacePicker'

export function FactoryShortcut() {
  const selection = useContext(WorkspaceSelectionContext)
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
      aria-label="Request a Factory quote"
      onClick={() =>
        void Promise.resolve(selection.select(target.id)).catch(reportRejection)
      }
    >
      <CustomIcon name="clipboardCheckmark" aria-hidden />
      <span className="hidden lg:inline">Request quote</span>
      <Tooltip position="top-right">Request manufacturing quote</Tooltip>
    </ActionButton>
  )
}
