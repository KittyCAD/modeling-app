import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'
import usePlatform from '@src/hooks/usePlatform'
import type { KclManager } from '@src/lang/KclManager'
import { reportRejection } from '@src/lib/trap'
import { refreshPage } from '@src/lib/utils'
import type { CommandScope } from '@src/registry/contracts/commands'
import {
  findKeymapItemForCommand,
  keymapKeystrokesDisplay,
  type KeymapService,
} from '@src/registry/contracts/keymap'
import { APP_COMMAND_IDS } from '@src/registry/extensions/commands/appCommands'
import { type HTMLProps, type MouseEventHandler } from 'react'

export const headerHistoryControlsClassName =
  'flex shrink-0 items-center gap-0.5 [&>button]:grid [&>button]:size-7 [&>button]:place-items-center [&>button]:rounded-md [&>button]:border-0 [&>button:enabled:hover]:bg-black/5 dark:[&>button:enabled:hover]:bg-white/10 [&>button:focus-visible]:outline [&>button:focus-visible]:outline-primary'

export function UndoRedoButtons({
  kclManager,
  keymap,
  keymapScopes,
  ...props
}: HTMLProps<HTMLDivElement> & {
  kclManager: Pick<
    KclManager,
    | 'undo'
    | 'redo'
    | 'undoDepth'
    | 'redoDepth'
    | 'historyOperationInProgress'
    | 'flushWriteToFile'
  >
  keymap?: Pick<KeymapService, 'getCurrentScopes' | 'keymap'>
  keymapScopes: readonly CommandScope[]
}) {
  useSignals()
  return (
    <UndoRedoControls
      {...props}
      keymap={keymap}
      keymapScopes={keymapScopes}
      undo={() => kclManager.undo()}
      redo={() => kclManager.redo()}
      undoDisabled={
        kclManager.undoDepth.value === 0 ||
        kclManager.historyOperationInProgress.value
      }
      redoDisabled={
        kclManager.redoDepth.value === 0 ||
        kclManager.historyOperationInProgress.value
      }
      reload={() => {
        kclManager
          .flushWriteToFile()
          .then((saved) => {
            if (saved) return refreshPage('Top app bar')
          })
          .catch(reportRejection)
      }}
    />
  )
}

export function UndoRedoControls({
  undo,
  redo,
  undoDisabled,
  redoDisabled,
  keymap,
  keymapScopes,
  reload,
  ...props
}: HTMLProps<HTMLDivElement> & {
  keymap?: Pick<KeymapService, 'getCurrentScopes' | 'keymap'>
  keymapScopes: readonly CommandScope[]
  undo: MouseEventHandler
  redo: MouseEventHandler
  undoDisabled: boolean
  redoDisabled: boolean
  reload?: MouseEventHandler
}) {
  useSignals()
  const platform = usePlatform()
  const currentScopes = keymap?.getCurrentScopes()
  const keybindingDisplay = (
    command: string,
    fallbackKeystrokes: readonly string[]
  ) =>
    keymapKeystrokesDisplay(
      keymap && currentScopes
        ? findKeymapItemForCommand(
            keymap.keymap.value,
            command,
            currentScopes,
            keymapScopes
          )?.keystrokes
        : fallbackKeystrokes,
      platform
    )

  return (
    <div {...props}>
      <UndoOrRedoButton
        label="Undo"
        keyboardShortcut={keybindingDisplay(APP_COMMAND_IDS.editor.undo, [
          'mod+z',
        ])}
        iconName="arrowTurnLeft"
        onClick={undo}
        className="rounded-r-none"
        disabled={undoDisabled}
      />
      <UndoOrRedoButton
        label="Redo"
        keyboardShortcut={keybindingDisplay(APP_COMMAND_IDS.editor.redo, [
          'mod+shift+z',
        ])}
        iconName="arrowTurnRight"
        onClick={redo}
        className="rounded-none"
        disabled={redoDisabled}
      />
      {/** TODO: Remove the refresh button when users don't need it so much. */}
      {reload && (
        <UndoOrRedoButton
          label="Reload"
          iconName="arrowRotateFullRight"
          onClick={reload}
          className="rounded-l-none"
          disabled={false}
        />
      )}
    </div>
  )
}

interface UndoOrRedoButtonProps extends HTMLProps<HTMLButtonElement> {
  label: string
  onClick: MouseEventHandler
  iconName: 'arrowTurnRight' | 'arrowTurnLeft' | 'arrowRotateFullRight'
  keyboardShortcut?: string
  disabled: boolean
}

function UndoOrRedoButton({
  onClick,
  disabled,
  iconName,
  label,
  keyboardShortcut,
  className,
  ...rest
}: UndoOrRedoButtonProps) {
  return (
    <button
      {...rest}
      type="button"
      aria-label={label}
      onClick={onClick}
      className={`p-0 m-0 border-transparent dark:border-transparent focus-visible:b-default disabled:bg-transparent dark:disabled:bg-transparent disabled:border-transparent dark:disabled:border-transparent disabled:text-4 ${className}`}
      disabled={disabled}
    >
      <CustomIcon name={iconName} className="w-6 h-6" />
      <Tooltip
        position="bottom"
        hoverOnly={true}
        contentClassName="text-sm max-w-none flex items-center gap-4"
      >
        <span>{label}</span>
        {keyboardShortcut && (
          <kbd className="hotkey capitalize">{keyboardShortcut}</kbd>
        )}
      </Tooltip>
    </button>
  )
}
