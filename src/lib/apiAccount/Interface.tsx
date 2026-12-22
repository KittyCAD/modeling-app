import { Menu } from '@headlessui/react'
import { AreaActionMenu } from '@src/lib/workspaces/AreaActionMenu'
import { WorkspaceIntro } from '@src/lib/workspaces/WorkspaceIntro'
import { areaNotice } from '@src/lib/workspaces/areaNotice'
import type { ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import type { InterfaceTool } from '@src/lib/apiAccount/shortcuts'
import { reportRejection } from '@src/lib/trap'
import styles from './Interface.module.css'

export function Interface({
  tools,
  introduction,
}: {
  introduction?: ReadonlySignal<
    { create: InterfaceTool; openWorkspace: () => Promise<void> } | undefined
  >
  tools: ReadonlySignal<readonly InterfaceTool[]>
}) {
  useSignals()
  if (!tools.value.length)
    return <p className={areaNotice.info}>Interface tools are unavailable.</p>
  const intro = introduction?.value
  if (intro) {
    const { create, openWorkspace } = intro
    return (
      <div className={styles.body}>
        <WorkspaceIntro
          heading="Automate CAD with Zoo’s APIs, MCP, and CLI."
          newSince="2026-12-20T17:10:00Z"
        >
          <ActionButton
            Element="button"
            type="button"
            variant="primary"
            onClick={() => void create.open().catch(reportRejection)}
          >
            <CustomIcon name={create.icon} aria-hidden />
            {create.label}
          </ActionButton>
          <ActionButton
            Element="button"
            type="button"
            variant="secondary"
            onClick={() => void openWorkspace().catch(reportRejection)}
          >
            <CustomIcon name="arrowRight" aria-hidden />
            Interface Workspace
          </ActionButton>
          <AreaActionMenu label="All tools">
            {tools.value.map((tool) => (
              <Menu.Item key={tool.label}>
                <button
                  type="button"
                  className="menuButton ui-active:bg-primary/15"
                  onClick={() => void tool.open().catch(reportRejection)}
                >
                  <CustomIcon name={tool.icon} aria-hidden />
                  {tool.label}
                </button>
              </Menu.Item>
            ))}
          </AreaActionMenu>
        </WorkspaceIntro>
      </div>
    )
  }

  return (
    <div className={`${styles.body} bg-default text-default`}>
      <div className={styles.shortcutScroll}>
        <div className={`${styles.content} ${styles.shortcuts}`}>
          {tools.value.map(({ label, icon, open }) => (
            <ActionButton
              Element="button"
              type="button"
              key={label}
              title={label}
              variant="secondary"
              size="lg"
              onClick={() => void open().catch(reportRejection)}
            >
              <CustomIcon name={icon} aria-hidden="true" />
              <span>{label}</span>
            </ActionButton>
          ))}
        </div>
      </div>
    </div>
  )
}
