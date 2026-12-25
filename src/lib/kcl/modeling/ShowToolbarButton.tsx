import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'

export function ShowToolbarButton({
  show,
  disabledReason,
}: {
  show?: () => void
  disabledReason?: string
}) {
  return (
    <AreaMenu>
      <ActionButton
        Element="button"
        type="button"
        variant="ghost"
        size="sm"
        iconOnly
        className="order-first"
        aria-label="Show toolbar"
        disabled={!show || !!disabledReason}
        onClick={show}
      >
        <CustomIcon name="sketch" aria-hidden />
        <Tooltip position="bottom" keepInViewport>
          {disabledReason ?? 'Show toolbar'}
        </Tooltip>
      </ActionButton>
    </AreaMenu>
  )
}
