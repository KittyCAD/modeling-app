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
    <button
      type="button"
      className="flex gap-1 items-center py-0 pl-0.5 pr-1 sm:pr-0.5 m-0 text-primary dark:text-inherit bg-chalkboard-10/80 dark:bg-chalkboard-100/50 hover:bg-chalkboard-10 dark:hover:bg-chalkboard-100 border border-solid border-primary/50 hover:border-primary active:border-primary"
      data-command-scope-preserve-focus="true"
      onPointerDown={(event) => event.preventDefault()}
      onClick={open}
      data-testid={interactions.commandPaletteOpen.testId}
      data-interaction-id={interactions.commandPaletteOpen.id}
      data-expect-interaction-ms={interactions.commandPaletteOpen.budgetMs}
      data-onboarding-id="command-bar-open-button"
    >
      <CustomIcon name="command" className="w-5 h-5" />
      <span>Commands</span>
      {commandPaletteKeybinding && (
        <kbd className="hidden sm:block dark:bg-chalkboard-80 font-mono rounded-sm text-primary/70 dark:text-inherit inline-block px-1">
          {commandPaletteKeybinding}
        </kbd>
      )}
    </button>
  )
})
