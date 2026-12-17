import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { Menu } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import {
  EditableCopyButton,
  getEditableCopyAction,
} from '@src/lib/cloudProjects/EditableCopyButton'
import { findHomeProjectByPath } from '@src/lib/homeProjects'
import { commandSystemService } from '@src/registry/contracts/commands'
import {
  homeProjectActionsService,
  homeProjectEntriesFacet,
} from '@src/registry/contracts/homeProjects'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import { HeaderMenu } from '@src/components/layout/Panel/HeaderMenu'
import { useModelingContext } from '@src/hooks/useModelingContext'
import { useApp } from '@src/lib/boot'
import { browserSaveFile } from '@src/lib/browserSaveFile'
import type { LayoutPanelProps } from '@src/components/layout/Panel'
import { ZookeeperConversationPane } from '@src/lib/zookeeper/components/ZookeeperConversationPane'
import {
  ZookeeperNotice,
  zookeeperNoticeActionClassName,
} from '@src/lib/zookeeper/components/ZookeeperNotice'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import {
  ZookeeperConversationToMarkdown,
  type MlCopilotModeId,
  type ZookeeperManagerActor,
} from '@src/lib/zookeeper/zookeeperManagerMachine'

export function ZookeeperConversationPaneWrapper(
  props: {
    layout: { id: string; label: string }
    onClose?: LayoutPanelProps['onClose']
  } & (
    | { controller: ZookeeperSessionController; readOnlyProjectPath?: never }
    | { controller?: never; readOnlyProjectPath: string }
  )
) {
  useSignals()
  const { auth, settings, registry, userFeatures, projectSignal } = useApp()
  const migrationEnabled = userFeatures.useHas('zookeeper_kcl_migration', false)
  const canMigrateKcl =
    migrationEnabled &&
    projectSignal.value?.executingEditor.value?.kclProgramVersionSignal
      .value === '2.0'
  const { context: contextModeling } = useModelingContext()
  const settingsValues = settings.useSettings()
  const user = auth.useUser()
  const renderFrame = (menu: React.ReactNode, content: React.ReactNode) => (
    <LayoutPanel
      title={props.layout.label}
      id={`${props.layout.id}-pane`}
      className="border-none"
    >
      <LayoutPanelHeader
        id={props.layout.id}
        icon="sparkles"
        title="Zookeeper"
        onClose={props.onClose}
        Menu={menu}
      />
      {content}
    </LayoutPanel>
  )
  const { readOnlyProjectPath } = props
  if (readOnlyProjectPath !== undefined) {
    const onCopy = getEditableCopyAction(
      findHomeProjectByPath(
        registry.observe(homeProjectEntriesFacet).value,
        readOnlyProjectPath
      ),
      registry.optional(commandSystemService),
      registry.optional(homeProjectActionsService)
    )
    return <ZookeeperPane renderFrame={renderFrame} onCopy={onCopy} />
  }
  return (
    <ZookeeperPane
      renderFrame={renderFrame}
      controller={props.controller}
      canMigrateKcl={canMigrateKcl}
      selectionRanges={contextModeling.selectionRanges}
      zookeeperMode={settingsValues.app.zookeeperMode}
      userAvatarSrc={user?.image}
      onMlCopilotModeChange={(mode: MlCopilotModeId | undefined) =>
        settings.actor.send({
          type: 'set.app.zookeeperMode',
          data: { level: 'project', value: mode },
        })
      }
    />
  )
}

type ConversationProps = React.ComponentProps<typeof ZookeeperConversationPane>
export function ZookeeperPane(
  props: {
    renderFrame?: (
      menu: React.ReactNode,
      content: React.ReactNode
    ) => React.ReactNode
  } & (
    | ({ controller: ZookeeperSessionController } & Pick<
        ConversationProps,
        | 'canMigrateKcl'
        | 'selectionRanges'
        | 'zookeeperMode'
        | 'userAvatarSrc'
        | 'onMlCopilotModeChange'
      >)
    | { controller?: undefined; onCopy?: () => void }
  )
) {
  const { controller } = props
  const menu = controller && (
    <ZookeeperConversationMenu actor={controller.actor} />
  )
  const content = controller ? (
    <ZookeeperConversationPane
      controller={controller}
      canMigrateKcl={props.canMigrateKcl}
      selectionRanges={props.selectionRanges}
      zookeeperMode={props.zookeeperMode}
      userAvatarSrc={props.userAvatarSrc}
      onMlCopilotModeChange={props.onMlCopilotModeChange}
    />
  ) : (
    <div className="max-h-full self-end overflow-y-auto">
      <ZookeeperNotice
        role="status"
        title="This project is view-only"
        description="Zookeeper needs edit access to the open project."
      >
        {props.onCopy && (
          <EditableCopyButton
            onClick={props.onCopy}
            className={getActionButtonClasses({
              className: zookeeperNoticeActionClassName,
            })}
          />
        )}
      </ZookeeperNotice>
    </div>
  )
  return props.renderFrame ? (
    props.renderFrame(menu, content)
  ) : (
    <>
      <AreaMenu>
        {controller && (
          <span className="mr-1 flex" title="New Conversation">
            <ActionButton
              Element="button"
              type="button"
              variant="secondary"
              size="sm"
              iconOnly
              className="disabled:!bg-transparent disabled:!text-default"
              aria-label="New Conversation"
              disabled
            >
              <CustomIcon name="newConversation" aria-hidden="true" />
            </ActionButton>
          </span>
        )}
        {menu}
      </AreaMenu>
      {content}
    </>
  )
}

const ZookeeperConversationMenu = ({
  actor,
}: {
  actor: ZookeeperManagerActor
}) => (
  <HeaderMenu>
    <Menu.Item>
      <button
        type="button"
        onClick={() => {
          const context = actor.getSnapshot().context
          const markdown = ZookeeperConversationToMarkdown(context.conversation)
          const blob = new Blob([new TextEncoder().encode(markdown)], {
            type: 'text/markdown',
          })
          void browserSaveFile(
            blob,
            `${context.conversationId ?? new Date().toISOString()}.md`,
            ''
          )
        }}
        className="menuButton"
      >
        <span>Export conversation</span>
      </button>
    </Menu.Item>
  </HeaderMenu>
)
