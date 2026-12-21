import { Menu, Portal } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import { useContext, useId, useRef } from 'react'
import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'
import { useApp } from '@src/lib/boot'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import { useRecentChatNavigation } from '@src/lib/zookeeper/components/useRecentChatNavigation'
import { composerDraftService } from '@src/lib/zookeeper/registry/drafts'
import styles from './NewChatButton.module.css'

export function NewChatButton({
  location = 'header',
  onClick,
}: {
  location?: 'header' | 'list' | 'empty'
  onClick: (event: { currentTarget: HTMLButtonElement }) => void
}) {
  useSignals()
  const { registry } = useApp()
  const { hasDesignDraft, newProjectDraft } = useRecentChatNavigation()
  const trigger = useRef<HTMLButtonElement>(null)
  const anchorName = `--new-chat-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const project = useContext(ProjectZookeeperContext)?.opening.project.value
  const drafts = registry.optional(composerDraftService)?.current.value
  const firstPrompts = drafts?.firstPrompts.value
  const hasDraft = firstPrompts?.some(
    (draft) => draft.projectPath === project?.contents.path
  )
  const resumeNewProject =
    hasDesignDraft || firstPrompts?.some((draft) => !draft.projectPath)
  const label = !project && hasDraft ? 'Resume draft' : 'New chat'
  const empty = location === 'empty'
  const className = getActionButtonClasses({
    size: empty ? 'md' : 'sm',
    variant: empty ? 'zookeeper' : 'secondary',
    className: styles[location],
  })
  const content = (
    <>
      <CustomIcon name="newConversation" aria-hidden="true" />
      <span className="truncate">{label}</span>
      {project && (
        <CustomIcon
          name="caretDown"
          aria-hidden="true"
          className={styles.caret}
        />
      )}
      <Tooltip
        position="bottom"
        keepInViewport
        hoverDelayMs={450}
        wrapperClassName="!py-1"
        contentClassName="max-w-[min(22rem,90vw)] whitespace-normal break-words text-xs"
      >
        {label}
      </Tooltip>
    </>
  )
  if (!project) {
    return (
      <button
        type="button"
        className={className}
        aria-label={label}
        onClick={onClick}
      >
        {content}
      </button>
    )
  }

  return (
    <Menu>
      <Menu.Button
        type="button"
        ref={trigger}
        aria-label={label}
        className={className}
        style={{ anchorName }}
      >
        {content}
      </Menu.Button>
      <Portal>
        <Menu.Items
          className="studio-menu fixed z-50 flex max-h-[calc(100vh-1rem)] w-60 max-w-[calc(100vw-1rem)] flex-col overflow-y-auto p-1"
          style={{
            positionAnchor: anchorName,
            right: 'anchor(right)',
            top: 'anchor(bottom)',
            marginTop: 4,
            positionTryFallbacks:
              'flip-block, flip-inline, flip-block flip-inline',
          }}
        >
          <ChatDestination
            icon="model"
            label={`${hasDraft ? 'Resume draft in' : 'In'} ${project.metadata.title}`}
            detail={
              project.metadata.readWriteAccess === false
                ? 'View-only project'
                : 'Current project'
            }
            disabled={project.metadata.readWriteAccess === false}
            onClick={() => {
              if (trigger.current) {
                onClick({ currentTarget: trigger.current })
              }
            }}
          />
          <div
            aria-hidden="true"
            className="mx-1 my-0.5 border-0 border-t border-solid b-4/50"
          />
          <ChatDestination
            icon="folderPlus"
            label="In a new project"
            detail={
              resumeNewProject
                ? 'Resumes draft in Design'
                : 'Opens a new Design tab'
            }
            onClick={newProjectDraft}
          />
        </Menu.Items>
      </Portal>
    </Menu>
  )
}

function ChatDestination({
  icon,
  label,
  detail,
  disabled,
  onClick,
}: {
  icon: CustomIconName
  label: string
  detail: string
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <Menu.Item
      as="button"
      type="button"
      className={styles.destination}
      disabled={disabled}
      onClick={onClick}
    >
      <CustomIcon
        name={icon}
        aria-hidden="true"
        className="size-5 shrink-0 text-2"
      />
      <span className="min-w-0">
        <span className="block truncate" title={label}>
          {label}
        </span>
        <span className="block text-xs font-normal text-2">{detail}</span>
      </span>
    </Menu.Item>
  )
}
