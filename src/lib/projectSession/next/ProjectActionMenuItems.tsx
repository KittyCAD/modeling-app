import { cloudProjectId } from '@src/lib/projectSession/next/types'
import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import usePlatform from '@src/hooks/usePlatform'
import { STEP_CONVERSION_COMMAND } from '@src/lib/zookeeper/stepConversion'
import { selectCommand } from '@src/lib/commandUtils'
import {
  PROJECT_IMPORT_COMMAND,
  PROJECT_ARCHIVE_COMMAND,
} from '@src/lib/projectSession/registry/menuCommands'
import { EXPORT_PROJECT_ARCHIVE_LABEL } from '@src/lib/constants'
import {
  openProjectMenuCommand,
  type ProjectMenuItemProps,
} from '@src/lib/projectSession/next/projectMenu'
import { selectedShell } from '@src/lib/navigation/selection'
import { revealInFileExplorer } from '@src/lib/revealInFileExplorer'
import { openSettingsFromMenu } from '@src/lib/settings/menu'
import type { CommandSystemService } from '@src/registry/contracts/commands'
import { keymapKeystrokesDisplay } from '@src/registry/contracts/keymap'
import type { RouterRegistryService } from '@src/lib/navigation/registry/contract'
import {
  GetDesktopAppLink,
  OpenInDesktopAppLink,
} from '@src/lib/getDesktopApp/GetDesktopApp'

function Shortcut({ keystrokes }: { keystrokes?: readonly string[] }) {
  const hint = keymapKeystrokesDisplay(keystrokes, usePlatform())
  return hint ? <kbd className="hotkey ml-auto shrink-0">{hint}</kbd> : null
}

export function ProjectSettingsMenuItem({
  router,
  keystrokes,
  session,
  className,
  close,
}: ProjectMenuItemProps & {
  router: () => RouterRegistryService
  keystrokes?: readonly string[]
}) {
  return (
    <li className="contents">
      <ActionButton
        Element="button"
        tabIndex={0}
        className={className}
        onClick={() => {
          if (session.signal.aborted) return
          const navigation = router()
          if (!selectedShell(navigation)?.project) return
          openSettingsFromMenu(navigation, { tab: 'project' })
          close()
        }}
      >
        Project settings
        <Shortcut keystrokes={keystrokes} />
      </ActionButton>
    </li>
  )
}

/** Menu clicks and keyboard dispatch select the same registered session-bound commands. */
type CommandMenuProps = ProjectMenuItemProps & {
  commands: () => CommandSystemService
  keystrokes?: readonly string[]
}

function SessionCommandMenuItem({
  commands,
  keystrokes,
  session,
  className,
  close,
  command,
  label,
  disabled = false,
}: CommandMenuProps & {
  command: Parameters<typeof selectCommand>[1]
  label: string
  disabled?: boolean
}) {
  return (
    <li className="contents">
      <ActionButton
        Element="button"
        tabIndex={0}
        className={className}
        disabled={disabled}
        onClick={() => {
          openProjectMenuCommand({ session, close }, () =>
            selectCommand(commands(), command)
          )
        }}
      >
        {label}
        <Shortcut keystrokes={keystrokes} />
      </ActionButton>
    </li>
  )
}
export function RenameProjectMenuItem({
  projectId,
  ...props
}: CommandMenuProps & { projectId: string }) {
  return (
    <SessionCommandMenuItem
      {...props}
      command={{
        groupId: 'projects',
        name: 'Rename project',
        argDefaultValues: { oldName: projectId },
      }}
      label="Rename project"
    />
  )
}

export function ImportProjectMenuItem(props: CommandMenuProps) {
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
export function ConvertProjectMenuItem(props: CommandMenuProps) {
  useSignals()
  return (
    <SessionCommandMenuItem
      {...props}
      command={STEP_CONVERSION_COMMAND}
      label={STEP_CONVERSION_COMMAND.name}
      disabled={!props.session.project.value.metadata.readWriteAccess}
    />
  )
}
export function ExportProjectMenuItem(props: CommandMenuProps) {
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
        tabIndex={0}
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
  const project = session.project.value
  return (
    <OpenInDesktopAppLink
      id={cloudProjectId(project)}
      versionId={project.version?.versionId}
      className={className}
      close={close}
    />
  )
}
