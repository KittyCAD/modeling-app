import { ZookeeperPaneFrame } from '@src/lib/zookeeper/components/ZookeeperPaneFrame'
import { Menu } from '@headlessui/react'
import { CreateEditableCopyButton } from '@src/components/CreateEditableCopyButton'
import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import { HeaderMenu } from '@src/components/layout/Panel/HeaderMenu'
import { useModelingContext } from '@src/hooks/useModelingContext'
import { useApp } from '@src/lib/boot'
import { browserSaveFile } from '@src/lib/browserSaveFile'
import type { AreaTypeComponentProps } from '@src/lib/layout'
import { ZookeeperConversationPane } from '@src/lib/zookeeper/components/ZookeeperConversationPane'
import {
  ZookeeperNotice,
  zookeeperNoticeActionClassName,
} from '@src/lib/zookeeper/components/ZookeeperNotice'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import {
  ZookeeperConversationToMarkdown,
  type ZookeeperManagerActor,
} from '@src/lib/zookeeper/zookeeperManagerMachine'

type PaneProps = Pick<AreaTypeComponentProps, 'layout' | 'onClose'> &
  (
    | { controller: ZookeeperSessionController; readOnlyProjectPath?: never }
    | { controller?: never; readOnlyProjectPath: string }
  )

export function ZookeeperConversationPaneWrapper(props: PaneProps) {
  const { context } = useModelingContext()
  return <ZookeeperPane {...props} selectionRanges={context.selectionRanges} />
}

export function ZookeeperPane(
  props: PaneProps & {
    selectionRanges: React.ComponentProps<
      typeof ZookeeperConversationPane
    >['selectionRanges']
  }
) {
  const { registry } = useApp()
  const { controller } = props

  return (
    <ZookeeperPaneFrame
      {...props}
      menu={
        controller && <ZookeeperConversationMenu actor={controller.actor} />
      }
    >
      {controller ? (
        <ConfiguredConversation
          controller={controller}
          selectionRanges={props.selectionRanges}
        />
      ) : (
        <div className="max-h-full self-end overflow-y-auto">
          <ZookeeperNotice
            role="status"
            title="This project is read-only"
            description="Zookeeper needs edit access to the open project."
          >
            <CreateEditableCopyButton
              registry={registry}
              projectPath={props.readOnlyProjectPath}
              className={getActionButtonClasses({
                className: zookeeperNoticeActionClassName,
              })}
            />
          </ZookeeperNotice>
        </div>
      )}
    </ZookeeperPaneFrame>
  )
}

function ConfiguredConversation({
  controller,
  selectionRanges,
}: Pick<
  React.ComponentProps<typeof ZookeeperConversationPane>,
  'controller' | 'selectionRanges'
>) {
  const { auth, settings } = useApp()
  const settingsValues = settings.useSettings()
  const user = auth.useUser()
  return (
    <ZookeeperConversationPane
      controller={controller}
      selectionRanges={selectionRanges}
      zookeeperMode={settingsValues.app.zookeeperMode}
      userAvatarSrc={user?.image}
      onMlCopilotModeChange={(mode) => {
        settings.actor.send({
          type: 'set.app.zookeeperMode',
          data: { level: 'project', value: mode },
        })
      }}
    />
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
