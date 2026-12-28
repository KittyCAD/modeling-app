import { Menu } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import type { LayoutPanelProps } from '@src/components/layout/Panel'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import { HeaderMenu } from '@src/components/layout/Panel/HeaderMenu'
import { useApp } from '@src/lib/boot'
import { browserSaveFile } from '@src/lib/browserSaveFile'
import {
  EditableCopyButton,
  getEditableCopyAction,
} from '@src/lib/cloudProjects/EditableCopyButton'
import { findHomeProjectByPath } from '@src/lib/homeProjects'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { ZookeeperConversationPane } from '@src/lib/zookeeper/components/ZookeeperConversationPane'
import { ZookeeperNotice } from '@src/lib/zookeeper/components/ZookeeperNotice'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import {
  type MlCopilotModeId,
  ZookeeperConversationToMarkdown,
  type ZookeeperManagerActor,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import type { Selections } from '@src/machines/modelingSharedTypes'
import { commandSystemService } from '@src/registry/contracts/commands'
import {
  homeProjectActionsService,
  homeProjectEntriesFacet,
} from '@src/registry/contracts/homeProjects'

export function ZookeeperConversationPaneWrapper(
  props: {
    selectionRanges?: Selections | null
    canMigrateKcl?: boolean
    layout: { id: string; label: string }
    onClose?: LayoutPanelProps['onClose']
  } & (
    | { controller: ZookeeperSessionController; readOnlyProjectPath?: never }
    | { controller?: never; readOnlyProjectPath: string }
  )
) {
  useSignals()
  const { settings, registry } = useApp()
  const settingsValues = settings.useSettings()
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
      canMigrateKcl={props.canMigrateKcl}
      selectionRanges={props.selectionRanges ?? null}
      zookeeperMode={settingsValues.app.zookeeperMode}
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
        | 'composer'
        | 'canMigrateKcl'
        | 'selectionRanges'
        | 'zookeeperMode'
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
      composer={props.composer}
      canMigrateKcl={props.canMigrateKcl}
      selectionRanges={props.selectionRanges}
      zookeeperMode={props.zookeeperMode}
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
              variant: 'zookeeper',
              size: 'sm',
              className: 'w-fit',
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
      <AreaMenu>{menu}</AreaMenu>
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
