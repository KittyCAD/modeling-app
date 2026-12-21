import { useSignals } from '@preact/signals-react/runtime'
import { useContext, type MouseEventHandler } from 'react'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'
import { useApp } from '@src/lib/boot'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import { composerDraftService } from '@src/lib/zookeeper/registry/drafts'
import styles from './NewChatButton.module.css'

export function NewChatButton({
  location = 'header',
  onClick,
}: {
  location?: 'header' | 'list' | 'empty'
  onClick: MouseEventHandler<HTMLButtonElement>
}) {
  useSignals()
  const { registry } = useApp()
  const project = useContext(ProjectZookeeperContext)?.opening.project.value
  const drafts = registry.optional(composerDraftService)?.current.value
  const hasDraft = drafts?.firstPrompts.value.some(
    (draft) => draft.projectPath === project?.contents.path
  )
  const action = hasDraft ? 'Resume draft' : 'New chat'
  const label = project ? `${action} in ${project.metadata.title}` : action
  const empty = location === 'empty'
  return (
    <ActionButton
      Element="button"
      type="button"
      size={empty ? 'md' : 'sm'}
      variant={empty ? 'zookeeper' : 'secondary'}
      aria-label={label}
      className={styles[location]}
      onClick={onClick}
    >
      <CustomIcon name="newConversation" aria-hidden="true" />
      <span className="truncate">
        {action}
        {project && (
          <span className={styles.project}> in {project.metadata.title}</span>
        )}
      </span>
      <Tooltip
        position="bottom"
        keepInViewport
        hoverDelayMs={450}
        wrapperClassName="!py-1"
        contentClassName="max-w-[min(22rem,90vw)] whitespace-normal break-words text-xs"
      >
        {label}
      </Tooltip>
    </ActionButton>
  )
}
