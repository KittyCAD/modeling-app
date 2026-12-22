import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import usePlatform from '@src/hooks/usePlatform'
import { interactions } from '@src/lib/interactionPerformance/definitions'
import { keymapKeystrokesDisplay } from '@src/registry/contracts/keymap'
import { memo } from 'react'

type CommandBarOpenButtonProps = {
  open: () => void
  keystrokes: readonly string[] | undefined
}

export const CommandBarOpenButton = memo(function CommandBarOpenButton({
  open,
  keystrokes,
}: CommandBarOpenButtonProps) {
  const commandPaletteKeybinding = keymapKeystrokesDisplay(
    keystrokes,
    usePlatform()
  )

  return (
    <ActionButton
      Element="button"
      type="button"
      variant="ghost"
      size="sm"
      className="shrink-0"
      data-command-scope-preserve-focus="true"
      onPointerDown={(event) => event.preventDefault()}
      onClick={open}
      data-testid={interactions.commandPaletteOpen.testId}
      data-interaction-id={interactions.commandPaletteOpen.id}
      data-expect-interaction-ms={interactions.commandPaletteOpen.budgetMs}
      data-onboarding-id="command-bar-open-button"
    >
      <CustomIcon name="command" aria-hidden="true" />
      <span>Commands</span>
      {commandPaletteKeybinding && (
        <kbd className="ml-1 hidden rounded bg-default/60 px-1 font-mono text-xs text-2 dark:bg-2 sm:block">
          {commandPaletteKeybinding}
        </kbd>
      )}
    </ActionButton>
  )
})
