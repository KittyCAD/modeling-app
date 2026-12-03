import { Popover } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import type { ActionButtonProps } from '@src/components/ActionButton'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { Logo } from '@src/components/Logo'
import { StepConversionDialog } from '@src/components/StepConversions'
import Tooltip from '@src/components/Tooltip'
import { useMenuListener } from '@src/hooks/useMenu'
import { useStepFilePicker } from '@src/hooks/useStepFilePicker'
import usePlatform from '@src/hooks/usePlatform'
import type { App } from '@src/lib/app'
import { sendAddFileToProjectCommandForCurrentProject } from '@src/lib/commandBarConfigs/applicationCommandConfig'
import { commandKey, selectCommand } from '@src/lib/commandUtils'
import {
  APP_NAME,
  EXPORT_MODEL_LABEL,
  EXPORT_PROJECT_ARCHIVE_COMMAND,
  EXPORT_PROJECT_ARCHIVE_LABEL,
} from '@src/lib/constants'
import { hotkeyDisplay } from '@src/lib/hotkeys'
import { isDesktop } from '@src/lib/isDesktop'
import { getProjectRelativeFilePath, PATHS } from '@src/lib/paths'
import type { FileEntry, Project } from '@src/lib/project'
import { getProjectDisplayName } from '@src/lib/projectDisplayName'
import { isStepFileName } from '@src/lib/stepToKcl'
import type { IndexLoaderData } from '@src/lib/types'
import {
  findKeymapItemForCommand,
  keymapKeystrokesDisplay,
  keymapScopesFacet,
  keymapService,
} from '@src/registry/contracts/keymap'
import {
  type ProjectExplorerProjectBreadcrumbBadge,
  type ProjectExplorerProjectBreadcrumbBadgeContext,
  type ProjectExplorerProjectMenuItem,
  type ProjectExplorerProjectMenuItemContext,
  projectExplorerProjectBreadcrumbBadgesFacet,
  projectExplorerProjectMenuItemsFacet,
} from '@src/registry/contracts/projectExplorer'
import { useSelector } from '@xstate/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
// eslint-disable-next-line zds/no-react-router-hooks -- URL-state migration: project-menu navigation (useNavigate).
import { Link, useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import type { SnapshotFrom } from 'xstate'

interface ProjectSidebarMenuProps extends React.PropsWithChildren {
  enableMenu?: boolean
  project?: Project
  file?: FileEntry
  app?: App
  absoluteFilePath?: string
  onProjectClose?: ProjectCloseHandler
  onHomeNavigate?: () => void
}

type ProjectCloseHandler = (
  file: FileEntry | null,
  projectPath: string | null,
  redirect: boolean
) => void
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

const noopProjectClose: ProjectCloseHandler = () => undefined
const noopHomeNavigate = () => undefined
const projectMenuItemLabelClassName = 'min-w-0 flex-1 truncate'
const projectMenuItemHotkeyClassName = 'hotkey shrink-0'

const ProjectSidebarMenu = ({
  project,
  file,
  enableMenu = false,
  app,
  absoluteFilePath,
  onProjectClose = noopProjectClose,
  onHomeNavigate = noopHomeNavigate,
  children,
}: ProjectSidebarMenuProps) => {
  // Make room for traffic lights on desktop left side.
  // TODO: make sure this doesn't look like shit on Linux or Windows
  const trafficLightsOffset = window.electron?.os.isMac ? 'ml-20' : ''
  const projectDisplayName = project ? getProjectDisplayName(project) : APP_NAME

  return (
    <div className={`!no-underline flex min-w-0 gap-2 ${trafficLightsOffset}`}>
      <div className="relative group/home">
        <AppLogoLink
          project={project}
          file={file}
          onProjectClose={onProjectClose}
          onHomeNavigate={onHomeNavigate}
        />
        <Tooltip position="bottom-left">Go home</Tooltip>
      </div>
      {enableMenu ? (
        app ? (
          <ProjectMenuPopover
            app={app}
            project={project}
            file={file}
            filePath={absoluteFilePath}
            onProjectClose={onProjectClose}
            onHomeNavigate={onHomeNavigate}
          />
        ) : null
      ) : (
        <span
          className="hidden self-center px-2 select-none cursor-default text-sm text-chalkboard-110 dark:text-chalkboard-20 whitespace-nowrap lg:block"
          data-testid="project-name"
        >
          {projectDisplayName}
        </span>
      )}
      {children}
    </div>
  )
}

function AppLogoLink({
  project,
  file,
  onProjectClose,
  onHomeNavigate,
}: {
  project?: IndexLoaderData['project']
  file?: IndexLoaderData['file']
  onProjectClose: ProjectCloseHandler
  onHomeNavigate: () => void
}) {
  return (
    <Link
      data-testid="app-logo"
      onClick={() => {
        onProjectClose(file || null, project?.path || null, false)
        onHomeNavigate()
      }}
      to={PATHS.HOME}
      className="cursor-pointer relative group-hover/home:before:outline h-full grid flex-none place-content-center group p-1.5 before:block before:content-[''] before:absolute before:inset-0 before:bottom-1 before:z-[-1] before:bg-primary before:rounded-b-sm hover:hue-rotate-0 dark:hover:brightness-100 hover:before:drop-shadow-tab-sm"
    >
      <Logo
        data-onboarding-id="app-logo"
        className="w-auto h-4 text-chalkboard-10"
      />
      <span className="sr-only">{APP_NAME}</span>
    </Link>
  )
}

function ProjectMenuPopover({
  app,
  project,
  file,
  filePath,
  onProjectClose,
  onHomeNavigate,
}: {
  app: App
  project?: IndexLoaderData['project']
  file?: IndexLoaderData['file']
  filePath?: string
  onProjectClose: ProjectCloseHandler
  onHomeNavigate: () => void
}) {
  useSignals()
  const { machineManager, commands, settings } = app
  const machineApiEnabled = settings.useSettings().app.machineApi.current
  const platform = usePlatform()
  const navigate = useNavigate()
  const keymap = app.registry.optional(keymapService)
  const keymapScopes = app.registry.observe(keymapScopesFacet).value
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
  const [conversionSource, setConversionSource] = useState<File>()
  const selectConversionSource = useCallback(
    (file: File) => {
      if (!isStepFileName(file.name)) {
        toast.error('Choose a STEP file with a .step or .stp extension.')
        return
      }
      if (!projectPath) {
        toast.error('Open a project before converting a STEP file.')
        return
      }
      setConversionSource(file)
    },
    [projectPath]
  )
  const { fileInputRef, pickFile } = useStepFilePicker(
    selectConversionSource,
    app.fileOperations
  )
  useMenuListener((data) => {
    if (data.menuLabel === 'File.Import STEP as editable KCL') {
      void pickFile()
    }
  })
  const contributedProjectMenuItems = app.registry.observe(
    projectExplorerProjectMenuItemsFacet
  ).value
  const contributedProjectBreadcrumbBadges = app.registry.observe(
    projectExplorerProjectBreadcrumbBadgesFacet
  ).value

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
  const machineCount = machineManager.machines.length
  // We filter this memoized list so that no orphan "break" elements are rendered.
  const projectMenuItems = useMemo<Exclude<ProjectMenuItem, null>[]>(
    () => {
      const items: ProjectMenuItem[] = [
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
          onClick: () => {
            const targetPath =
              filePath !== undefined
                ? filePath + PATHS.SETTINGS_PROJECT
                : PATHS.HOME + PATHS.SETTINGS_PROJECT
            void navigate(targetPath)
          },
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
          onClick: () =>
            sendAddFileToProjectCommandForCurrentProject(
              settings.actor,
              commands.actor
            ),
        },
        {
          id: 'convertStepToKcl',
          Element: 'button',
          children: (
            <span className={projectMenuItemLabelClassName}>Convert</span>
          ),
          onClick: () => void pickFile(),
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
              {!findCommand(exportCommandInfo) && (
                <Tooltip
                  position="right"
                  wrapperClassName="!max-w-none min-w-fit"
                >
                  Awaiting engine connection
                </Tooltip>
              )}
            </>
          ),
          disabled: !findCommand(exportCommandInfo),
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
              {!findCommand(makeCommandInfo) && (
                <Tooltip
                  position="right"
                  wrapperClassName="!max-w-none min-w-fit"
                >
                  Awaiting engine connection
                </Tooltip>
              )}
            </>
          ),
          disabled: !findCommand(makeCommandInfo) || machineCount === 0,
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
          onClick: () => {
            onProjectClose(file || null, project?.path || null, true)
            onHomeNavigate()
          },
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
      machineApiEnabled,
      // eslint-disable-next-line @typescript-eslint/unbound-method
      commands.send,
      onHomeNavigate,
      onProjectClose,
      projectPath,
      project,
      contributedProjectMenuItems,
      commands.actor,
      app.projectOperations,
      app.projectSession,
      file,
      filePath,
      machineCount,
      pickFile,
      navigate,
      projectArchiveKeybinding,
      projectSettingsKeybinding,
      settings.actor,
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
    <Popover className="relative min-w-0">
      {conversionSource && projectPath && (
        <StepConversionDialog
          source={conversionSource}
          projectPath={projectPath}
          onClose={() => setConversionSource(undefined)}
        />
      )}
      <input
        ref={fileInputRef}
        type="file"
        accept=".step,.stp"
        className="hidden"
        data-testid="step-to-kcl-file-input"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) {
            selectConversionSource(file)
          }
        }}
      />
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

export default ProjectSidebarMenu
