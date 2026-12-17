import { Popover } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import type { ActionButtonProps } from '@src/components/ActionButton'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'
import usePlatform from '@src/hooks/usePlatform'
import { commandKey, selectCommand } from '@src/lib/commandUtils'
import {
  EXPORT_MODEL_LABEL,
  EXPORT_PROJECT_ARCHIVE_COMMAND,
  EXPORT_PROJECT_ARCHIVE_LABEL,
} from '@src/lib/constants'
import { hotkeyDisplay } from '@src/lib/hotkeys'
import { isDesktop } from '@src/lib/isDesktop'
import { getProjectRelativeFilePath } from '@src/lib/paths'
import { getProjectDisplayName } from '@src/lib/projectDisplayName'
import type { IndexLoaderData } from '@src/lib/types'
import { isZooKeeperEditingLocked } from '@src/lib/zookeeper/zookeeperPromptState'
import type {
  CommandScope,
  CommandSystemService,
} from '@src/registry/contracts/commands'
import {
  findKeymapItemForCommand,
  keymapKeystrokesDisplay,
  type KeymapService,
} from '@src/registry/contracts/keymap'
import {
  type ProjectExplorerProjectBreadcrumbBadge,
  type ProjectExplorerProjectBreadcrumbBadgeContext,
  type ProjectExplorerProjectMenuItem,
  type ProjectExplorerProjectMenuItemContext,
} from '@src/registry/contracts/projectExplorer'
import { useSelector } from '@xstate/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SnapshotFrom } from 'xstate'

type ProjectMenuItem =
  | ActionButtonProps
  | {
      kind: 'contributed'
      item: ProjectExplorerProjectMenuItem
      context: ProjectExplorerProjectMenuItemContext
    }
  | {
      kind: 'break'
      id: string
    }
  | null
type ProjectBreadcrumbBadgeItem = {
  item: ProjectExplorerProjectBreadcrumbBadge
  context: ProjectExplorerProjectBreadcrumbBadgeContext
}

function isContributedProjectMenuItem(
  item: Exclude<ProjectMenuItem, null>
): item is Extract<
  Exclude<ProjectMenuItem, null>,
  {
    kind: 'contributed'
  }
> {
  return (
    typeof item === 'object' && 'kind' in item && item.kind === 'contributed'
  )
}

function isProjectMenuBreak(
  item: Exclude<ProjectMenuItem, null>
): item is Extract<
  Exclude<ProjectMenuItem, null>,
  {
    kind: 'break'
  }
> {
  return typeof item === 'object' && 'kind' in item && item.kind === 'break'
}

const projectMenuItemLabelClassName = 'min-w-0 flex-1 truncate'
const projectMenuItemHotkeyClassName = 'hotkey shrink-0'

export default function ProjectSidebarMenu({
  project,
  file,
  onOpenSettings,
  onGoHome,
  onAddFile,
  onRenameProject,
  commands,
  machineApiEnabled,
  machineCount,
  keymap,
  keymapScopes,
  contributedProjectMenuItems,
  contributedProjectBreadcrumbBadges,
}: {
  project: NonNullable<IndexLoaderData['project']>
  file?: IndexLoaderData['file']
  onOpenSettings: () => void
  onGoHome: () => void
  onAddFile: () => void
  onRenameProject?: () => void
  commands: Pick<CommandSystemService, 'actor' | 'send'>
  machineApiEnabled: boolean
  machineCount: number
  keymap?: Pick<KeymapService, 'getCurrentScopes' | 'keymap'>
  keymapScopes: readonly CommandScope[]
  contributedProjectMenuItems: readonly ProjectExplorerProjectMenuItem[]
  contributedProjectBreadcrumbBadges: readonly ProjectExplorerProjectBreadcrumbBadge[]
}) {
  useSignals()
  const platform = usePlatform()
  const currentScopes = keymap?.getCurrentScopes() ?? []
  const projectSettingsKeybinding = keymapKeystrokesDisplay(
    keymap
      ? findKeymapItemForCommand(
          keymap.keymap.value,
          'zds.settings.open',
          currentScopes,
          keymapScopes
        )?.keystrokes
      : [`mod+${isDesktop() ? '' : 'shift'}+,`],
    platform
  )
  const projectArchiveKeybinding = keymapKeystrokesDisplay(
    keymap &&
      findKeymapItemForCommand(
        keymap.keymap.value,
        commandKey(EXPORT_PROJECT_ARCHIVE_COMMAND),
        currentScopes,
        keymapScopes
      )?.keystrokes,
    platform
  )
  const commandsSelector = (state: SnapshotFrom<typeof commands.actor>) =>
    state.context.commands
  const commandList = useSelector(commands.actor, commandsSelector)
  const projectPath = project?.path
  const editingLocked = isZooKeeperEditingLocked(projectPath)
  const exportCommandInfo = { name: 'Export', groupId: 'modeling' }
  const makeCommandInfo = { name: 'Make', groupId: 'modeling' }
  const findCommand = useCallback(
    (obj: { name: string; groupId: string }) =>
      Boolean(
        commandList.find(
          (c) => c.name === obj.name && c.groupId === obj.groupId
        )
      ),
    [commandList]
  )
  // We filter this memoized list so that no orphan "break" elements are rendered.
  const projectMenuItems = useMemo<Exclude<ProjectMenuItem, null>[]>(
    () => {
      const items: ProjectMenuItem[] = [
        {
          id: 'rename-project',
          Element: 'button' as const,
          tabIndex: 0,
          children: (
            <span className={projectMenuItemLabelClassName}>
              Rename project
            </span>
          ),
          disabled: !onRenameProject,
          onClick: onRenameProject,
        },
        {
          id: 'settings',
          Element: 'button' as const,
          children: (
            <>
              <span
                className={projectMenuItemLabelClassName}
                data-testid="project-settings"
              >
                Project settings
              </span>
              {projectSettingsKeybinding && (
                <kbd className={projectMenuItemHotkeyClassName}>
                  {projectSettingsKeybinding}
                </kbd>
              )}
            </>
          ),
          onClick: onOpenSettings,
        },
        { kind: 'break', id: 'after-settings' },
        ...contributedProjectMenuItems.flatMap<ProjectMenuItem>((item) => {
          if (!projectPath || !project) {
            return []
          }

          const context = { projectPath, project }
          if (item.isVisible && !item.isVisible(context)) {
            return []
          }

          if (item.Component) {
            return [{ kind: 'contributed' as const, item, context }]
          }

          const disabled =
            typeof item.disabled === 'function'
              ? item.disabled(context)
              : item.disabled
          const label =
            typeof item.label === 'function' ? item.label(context) : item.label
          const dataTestId =
            typeof item.dataTestId === 'function'
              ? item.dataTestId(context)
              : item.dataTestId
          const className =
            typeof item.className === 'function'
              ? item.className(context)
              : item.className

          return [
            {
              id: item.id,
              Element: 'button' as const,
              className,
              children: (
                <span
                  className={projectMenuItemLabelClassName}
                  data-testid={dataTestId}
                >
                  {label}
                </span>
              ),
              disabled,
              onClick: () => item.onSelect?.(context),
            },
          ]
        }),
        {
          id: 'importFile',
          Element: 'button' as const,
          children: (
            <>
              <span className={projectMenuItemLabelClassName}>
                Add file to project
              </span>
              <kbd className={projectMenuItemHotkeyClassName}>
                {hotkeyDisplay('mod+alt+l', platform)}
              </kbd>
            </>
          ),
          onClick: onAddFile,
        },
        {
          id: 'export',
          Element: 'button' as const,
          children: (
            <>
              <span className={projectMenuItemLabelClassName}>
                {EXPORT_MODEL_LABEL}
              </span>
              <kbd className={projectMenuItemHotkeyClassName}>
                {hotkeyDisplay('ctrl+shift+e', platform)}
              </kbd>
              {(editingLocked || !findCommand(exportCommandInfo)) && (
                <Tooltip
                  position="right"
                  wrapperClassName="!max-w-none min-w-fit"
                >
                  {editingLocked
                    ? 'View-only while Zookeeper is working'
                    : 'Awaiting engine connection'}
                </Tooltip>
              )}
            </>
          ),
          disabled: editingLocked || !findCommand(exportCommandInfo),
          onClick: () => selectCommand(commands, exportCommandInfo),
        },
        {
          id: 'download-project-zip',
          Element: 'button' as const,
          children: (
            <>
              <span className={projectMenuItemLabelClassName}>
                {EXPORT_PROJECT_ARCHIVE_LABEL}
              </span>
              {projectArchiveKeybinding && (
                <kbd className={projectMenuItemHotkeyClassName}>
                  {projectArchiveKeybinding}
                </kbd>
              )}
              {!findCommand(EXPORT_PROJECT_ARCHIVE_COMMAND) && (
                <Tooltip
                  position="right"
                  wrapperClassName="!max-w-none min-w-fit"
                >
                  Project export unavailable
                </Tooltip>
              )}
            </>
          ),
          disabled: !findCommand(EXPORT_PROJECT_ARCHIVE_COMMAND),
          onClick: () =>
            selectCommand(commands, EXPORT_PROJECT_ARCHIVE_COMMAND),
        },
        {
          id: 'make',
          Element: 'button' as const,
          className: !isDesktop() || !machineApiEnabled ? 'hidden' : '',
          children: (
            <>
              <span className={projectMenuItemLabelClassName}>
                Make current part
              </span>
              {(editingLocked || !findCommand(makeCommandInfo)) && (
                <Tooltip
                  position="right"
                  wrapperClassName="!max-w-none min-w-fit"
                >
                  {editingLocked
                    ? 'View-only while Zookeeper is working'
                    : 'Awaiting engine connection'}
                </Tooltip>
              )}
            </>
          ),
          disabled:
            editingLocked ||
            !findCommand(makeCommandInfo) ||
            machineCount === 0,
          onClick: () => {
            selectCommand(commands, makeCommandInfo)
          },
        },
        { kind: 'break', id: 'before-go-home' },
        {
          id: 'go-home',
          Element: 'button' as const,
          children: (
            <span className={projectMenuItemLabelClassName}>Go to Home</span>
          ),
          onClick: onGoHome,
        },
      ]
      const visibleItems = items.filter(
        (props): props is Exclude<ProjectMenuItem, null> => {
          if (!props) {
            return false
          }
          if (isProjectMenuBreak(props)) {
            return true
          }
          if (isContributedProjectMenuItem(props)) {
            return true
          }
          return !props.className?.includes('hidden')
        }
      )
      const footerItems = visibleItems.filter(
        (props) =>
          isContributedProjectMenuItem(props) &&
          props.item.placement === 'footer'
      )

      return visibleItems
        .filter((props) => !footerItems.includes(props))
        .flatMap((props) => {
          if (isProjectMenuBreak(props) && props.id === 'before-go-home') {
            return [props, ...footerItems]
          }
          return [props]
        })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
    [
      platform,
      findCommand,
      editingLocked,
      machineApiEnabled,
      // eslint-disable-next-line @typescript-eslint/unbound-method
      commands.send,
      onGoHome,
      onOpenSettings,
      projectPath,
      project,
      contributedProjectMenuItems,
      commands.actor,
      onAddFile,
      onRenameProject,
      machineCount,
      projectArchiveKeybinding,
      projectSettingsKeybinding,
    ]
  )

  const projectBreadcrumbBadges = useMemo<ProjectBreadcrumbBadgeItem[]>(() => {
    if (!projectPath || !project) {
      return []
    }

    const context = { projectPath, project }
    return contributedProjectBreadcrumbBadges.flatMap((item) => {
      if (item.isVisible && !item.isVisible(context)) {
        return []
      }

      return [{ item, context }]
    })
  }, [contributedProjectBreadcrumbBadges, project, projectPath])

  const menuItemClassName =
    'relative !font-sans flex min-h-8 w-full items-center justify-start gap-2 rounded-sm px-2 py-1 cursor-pointer hover:bg-chalkboard-20 dark:hover:bg-chalkboard-80 border-none text-left text-sm leading-5 text-chalkboard-100 dark:text-chalkboard-10 '

  return (
    <Popover className="relative min-w-0 [-webkit-app-region:no-drag]">
      <ProjectBreadcrumbButton
        project={project}
        file={file}
        contributedBadges={projectBreadcrumbBadges}
      />
      <Popover.Panel
        data-testid="project-sidebar-menu"
        className={`z-10 absolute top-full left-0 mt-1 pb-1 w-64 bg-chalkboard-10 dark:bg-chalkboard-90
          border border-solid border-chalkboard-20 dark:border-chalkboard-90 rounded
          shadow-lg`}
      >
        {({ close }) => (
          <ul className="relative flex flex-col items-stretch content-stretch p-0.5">
            {projectMenuItems.map((props, index) => {
              if (isProjectMenuBreak(props)) {
                return index !== projectMenuItems.length - 1 ? (
                  <li key={props.id} className="contents">
                    <hr className="my-0 border-chalkboard-20 dark:border-chalkboard-80" />
                  </li>
                ) : null
              }

              if (isContributedProjectMenuItem(props)) {
                const Component = props.item.Component
                return Component ? (
                  <Component
                    key={props.item.id}
                    context={props.context}
                    className={menuItemClassName}
                    close={close}
                  />
                ) : null
              }

              const { id, className, children, ...rest } = props
              // Let the action's click run before unmounting its menu.
              return (
                <li key={id} className="contents" onClick={() => close()}>
                  <ActionButton
                    {...rest}
                    className={menuItemClassName + (className ?? '')}
                  >
                    {children}
                  </ActionButton>
                </li>
              )
            })}
          </ul>
        )}
      </Popover.Panel>
    </Popover>
  )
}

export function ProjectBreadcrumbButton({
  project,
  file,
  contributedBadges = [],
}: {
  project?: IndexLoaderData['project']
  file?: IndexLoaderData['file']
  contributedBadges?: ProjectBreadcrumbBadgeItem[]
}) {
  // Breadcrumb for project and project-relative file path
  const relativeFilePath = getProjectRelativeFilePath(project, file)
  const formattedRelativeFilePath = relativeFilePath.replaceAll('/', ' / ')
  const projectDisplayName = project ? getProjectDisplayName(project) : ''
  const breadCrumb = {
    projectName: projectDisplayName,
    sep: ' / ',
    filePath: formattedRelativeFilePath,
  }
  const breadCrumbTooltip = breadCrumb.projectName
    ? `${breadCrumb.projectName}${breadCrumb.sep}${breadCrumb.filePath}`
    : breadCrumb.filePath
  const projectNameRef = useRef<HTMLSpanElement>(null)
  const filePathRef = useRef<HTMLSpanElement>(null)
  const [isBreadCrumbTruncated, setIsBreadCrumbTruncated] = useState(false)
  const badgeClassName =
    'hidden shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium leading-none sm:inline-flex'

  useEffect(() => {
    const isTruncated = (element: HTMLElement | null) =>
      Boolean(element && element.scrollWidth > element.clientWidth)

    const updateTruncatedState = () => {
      setIsBreadCrumbTruncated(
        isTruncated(projectNameRef.current) || isTruncated(filePathRef.current)
      )
    }

    updateTruncatedState()

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(updateTruncatedState)
        : null

    if (projectNameRef.current) {
      resizeObserver?.observe(projectNameRef.current)
    }
    if (filePathRef.current) {
      resizeObserver?.observe(filePathRef.current)
    }

    window.addEventListener('resize', updateTruncatedState)

    return () => {
      resizeObserver?.disconnect()
      window.removeEventListener('resize', updateTruncatedState)
    }
  })

  return (
    <Popover.Button
      className="gap-1 rounded-sm mr-auto max-h-min min-w-0 max-w-full border-0 py-1 px-2 flex items-center focus-visible:outline-appForeground dark:hover:bg-chalkboard-90"
      data-testid="project-sidebar-toggle"
    >
      <div className="flex min-w-0 items-baseline py-0.5 text-sm">
        {project && (
          <>
            <span
              ref={projectNameRef}
              className="hidden whitespace-nowrap md:block max-w-80 truncate"
              data-testid="app-header-project-name"
            >
              {breadCrumb.projectName}
            </span>
            <span className="hidden whitespace-pre md:inline">
              {breadCrumb.sep}
            </span>
          </>
        )}
        <span
          ref={filePathRef}
          className="min-w-0 truncate text-sm text-chalkboard-110 dark:text-chalkboard-20 whitespace-nowrap"
          data-testid="app-header-file-name"
        >
          {breadCrumb.filePath}
        </span>
      </div>
      {contributedBadges.map(({ item, context }) => {
        if (item.Component) {
          const Component = item.Component
          return (
            <Component
              key={item.id}
              context={context}
              className={badgeClassName}
            />
          )
        }

        const label =
          typeof item.label === 'function' ? item.label(context) : item.label
        const dataTestId =
          typeof item.dataTestId === 'function'
            ? item.dataTestId(context)
            : item.dataTestId
        const className =
          typeof item.className === 'function'
            ? item.className(context)
            : item.className

        return (
          <span
            key={item.id}
            className={`${badgeClassName} ${className ?? ''}`}
            data-testid={dataTestId}
          >
            {label}
          </span>
        )
      })}
      <CustomIcon
        name="caretDown"
        className="w-4 h-4 shrink-0 text-chalkboard-70 dark:text-chalkboard-40 ui-open:rotate-180"
      />
      {isBreadCrumbTruncated && (
        <Tooltip
          position="bottom-left"
          hoverOnly
          contentClassName="max-w-[min(80vw,48rem)] break-all text-left"
        >
          {breadCrumbTooltip}
        </Tooltip>
      )}
    </Popover.Button>
  )
}
