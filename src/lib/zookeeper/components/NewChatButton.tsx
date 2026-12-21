import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'

export function NewChatButton({
  inList = false,
  onClick,
}: {
  inList?: boolean
  onClick: () => void
}) {
  const label = inList ? 'New chat in this workspace' : 'New chat'
  return (
    <ActionButton
      Element="button"
      type="button"
      size="sm"
      variant="secondary"
      iconOnly
      aria-label={label}
      title={label}
      className={inList ? undefined : 'order-first mr-1'}
      onClick={onClick}
    >
      <CustomIcon name="newConversation" aria-hidden="true" />
    </ActionButton>
  )
}
