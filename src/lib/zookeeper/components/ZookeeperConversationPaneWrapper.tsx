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
import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import { HeaderMenu } from '@src/components/layout/Panel/HeaderMenu'
import { useModelingContext } from '@src/hooks/useModelingContext'
import { FollowToggle } from '@src/lib/zookeeper/components/FollowToggle'
import { findLayoutParentNode } from '@src/lib/layout/utils'
import { ZOOKEEPER_PROJECT_DRAWER } from '@src/lib/zookeeper/registry/contract'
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

export function ZookeeperConversationPaneWrapper(
  props: Pick<AreaTypeComponentProps, 'layout' | 'onClose'> &
    (
      | { controller: ZookeeperSessionController; readOnlyProjectPath?: never }
      | { controller?: never; readOnlyProjectPath: string }
    )
) {
  useSignals()
  const { auth, settings, registry, layout, userFeatures, projectSignal } =
    useApp()
  const migrationEnabled = userFeatures.useHas('zookeeper_kcl_migration', false)
  const canMigrateKcl =
    migrationEnabled &&
    projectSignal.value?.executingEditor.value?.kclProgramVersionSignal
      .value === '2.0'
  const settingsValues = settings.useSettings()
  const user = auth.useUser()
  const { context: contextModeling } = useModelingContext()
  const { controller, readOnlyProjectPath } = props
  const root = controller?.follow?.available.value && layout.signal.value
  const parent =
    root &&
    findLayoutParentNode({ rootLayout: root, targetNodeId: props.layout.id })
  const hasDrawer =
    parent &&
    'controlBar' in parent &&
    parent.controlBar.type === 'contributed' &&
    parent.controlBar.id === ZOOKEEPER_PROJECT_DRAWER
  const onCopy =
    readOnlyProjectPath === undefined
      ? undefined
      : getEditableCopyAction(
          findHomeProjectByPath(
            registry.observe(homeProjectEntriesFacet).value,
            readOnlyProjectPath
          ),
          registry.optional(commandSystemService),
          registry.optional(homeProjectActionsService)
        )

  return (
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
        Menu={
          controller && <ZookeeperConversationMenu actor={controller.actor} />
        }
      />
      {root && !hasDrawer && <FollowToggle expanded compact={false} />}
      {controller ? (
        <ZookeeperConversationPane
          controller={controller}
          canMigrateKcl={canMigrateKcl}
          selectionRanges={contextModeling.selectionRanges}
          zookeeperMode={settingsValues.app.zookeeperMode}
          userAvatarSrc={user?.image}
          onMlCopilotModeChange={(mode) => {
            settings.actor.send({
              type: 'set.app.zookeeperMode',
              data: { level: 'project', value: mode },
            })
          }}
        />
      ) : (
        <div className="max-h-full self-end overflow-y-auto">
          <ZookeeperNotice
            role="status"
            title="This project is view-only"
            description="Zookeeper needs edit access to the open project."
          >
            {onCopy && (
              <EditableCopyButton
                onClick={onCopy}
                className={getActionButtonClasses({
                  className: zookeeperNoticeActionClassName,
                })}
              />
            )}
          </ZookeeperNotice>
        </div>
      )}
    </LayoutPanel>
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
