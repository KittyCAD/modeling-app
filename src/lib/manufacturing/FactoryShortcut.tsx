import { useContext } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import type { AppHeaderItemProps } from '@src/lib/appHeader/registry/contract'
import { reportRejection } from '@src/lib/trap'
import { WorkspaceSelectionContext } from '@src/lib/workspaces/WorkspacePicker'

export function FactoryShortcut({ className }: AppHeaderItemProps) {
  const selection = useContext(WorkspaceSelectionContext)
  const target = selection?.options.find(
    (item) => item.id === 'manufacture-kcl'
  )
  if (!selection || !target || selection.workspace?.id === target.id)
    return null
  return (
    <button
      type="button"
      className={className + ' [-webkit-app-region:no-drag]'}
      title="Request a Factory quote"
      aria-label="Request a Factory quote"
      onClick={() =>
        void Promise.resolve(selection.select(target.id)).catch(reportRejection)
      }
    >
      <CustomIcon name="clipboardCheckmark" aria-hidden className="h-4 w-4" />
      <span className="hidden lg:inline">Request quote</span>
    </button>
  )
}
