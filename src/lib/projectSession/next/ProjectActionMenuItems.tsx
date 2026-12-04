import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import usePlatform from '@src/hooks/usePlatform'
import { selectCommand } from '@src/lib/commandUtils'
import {
  PROJECT_IMPORT_COMMAND,
  PROJECT_ARCHIVE_COMMAND,
} from '@src/lib/projectSession/registry/menuCommands'
import { EXPORT_PROJECT_ARCHIVE_LABEL } from '@src/lib/constants'
import type { ProjectMenuItemProps } from '@src/lib/projectSession/next/projectMenu'
import { getProjectShellBasePath } from '@src/lib/projectSession/next/routePaths'
import { revealInFileExplorer } from '@src/lib/revealInFileExplorer'
import { buildDialogUrl, PATHS } from '@src/lib/routePaths'
import {
  findKeymapItemForCommand,
  keymapKeystrokesDisplay,
  keymapScopesFacet,
  keymapService,
} from '@src/registry/contracts/keymap'
import { routerService } from '@src/registry/contracts/router'
import {
  GetDesktopAppLink,
  OpenInDesktopAppLink,
} from '@src/registry/extensions/getDesktopApp/GetDesktopApp'

function Shortcut({
  app,
  command,
}: Pick<ProjectMenuItemProps, 'app'> & { command: string }) {
  useSignals()
  const platform = usePlatform()
  const keymap = app.registry.optional(keymapService)
  const hint =
    keymap &&
    keymapKeystrokesDisplay(
      findKeymapItemForCommand(
        keymap.keymap.value,
        command,
        keymap.getCurrentScopes(),
        app.registry.observe(keymapScopesFacet).value
      )?.keystrokes,
      platform
    )
  return hint ? <kbd className="hotkey ml-auto shrink-0">{hint}</kbd> : null
}

export function ProjectSettingsMenuItem({
  app,
  session,
  className,
  close,
}: ProjectMenuItemProps) {
  return (
    <li className="contents">
      <ActionButton
        Element="button"
        className={className}
        onClick={() => {
          if (session.signal.aborted) return
          const router = app.registry.required(routerService)
          const location = router.location.peek()
          const base = getProjectShellBasePath(location.pathname)
          if (!base) return
          void router.navigate(
            buildDialogUrl(base, PATHS.SETTINGS, location.search, 'project')
          )
          close()
        }}
      >
        Project settings
        <Shortcut app={app} command="zds.settings.open" />
      </ActionButton>
    </li>
  )
}

/** Menu clicks and keyboard dispatch select the same registered session-bound commands. */
function SessionCommandMenuItem({
  app,
  session,
  className,
  close,
  command,
  label,
  disabled = false,
}: ProjectMenuItemProps & {
  command: typeof PROJECT_IMPORT_COMMAND | typeof PROJECT_ARCHIVE_COMMAND
  label: string
  disabled?: boolean
}) {
  return (
    <li className="contents">
      <ActionButton
        Element="button"
        className={className}
        disabled={disabled}
        onClick={() => {
          if (session.signal.aborted) return
          selectCommand(app.commands, command)
          close()
        }}
      >
        {label}
        <Shortcut app={app} command={command.id} />
      </ActionButton>
    </li>
  )
}
export function ImportProjectMenuItem(props: ProjectMenuItemProps) {
  useSignals()
  return (
    <SessionCommandMenuItem
      {...props}
      command={PROJECT_IMPORT_COMMAND}
      label="Add file to project"
      disabled={!props.session.project.value.metadata.readWriteAccess}
    />
  )
}
export function ExportProjectMenuItem(props: ProjectMenuItemProps) {
  return (
    <SessionCommandMenuItem
      {...props}
      command={PROJECT_ARCHIVE_COMMAND}
      label={EXPORT_PROJECT_ARCHIVE_LABEL}
    />
  )
}

export function RevealProjectMenuItem({
  session,
  className,
  close,
}: ProjectMenuItemProps) {
  return (
    <li className="contents">
      <ActionButton
        Element="button"
        className={className}
        onClick={() => {
          if (session.signal.aborted) return
          revealInFileExplorer(session.project.peek().contents.path)
          close()
        }}
      >
        Reveal in file explorer
      </ActionButton>
    </li>
  )
}
export function DownloadDesktopMenuItem({
  className,
  close,
}: ProjectMenuItemProps) {
  return (
    <li className="contents">
      <GetDesktopAppLink
        className={className}
        testId="project-menu-get-desktop-app"
        onMouseUp={close}
      />
    </li>
  )
}
export function OpenDesktopMenuItem({
  session,
  className,
  close,
}: ProjectMenuItemProps) {
  return (
    <OpenInDesktopAppLink
      id={session.project.value.storage?.projectId}
      className={className}
      close={close}
    />
  )
}
