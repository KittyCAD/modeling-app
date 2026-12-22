import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { HeaderTooltip } from '@src/lib/appHeader/HeaderTooltip'
import type { Arrangement } from '@src/lib/workspaces/layout'
import styles from './ArrangeBar.module.css'

export function LayoutHistoryButtons({
  current,
  cancelMove,
}: {
  current: Arrangement
  cancelMove?: () => void
}) {
  useSignals()
  return (
    <>
      {(['undo', 'redo'] as const).map((action) => {
        const label = action === 'undo' ? 'Back' : 'Forward'
        return (
          <ActionButton
            key={action}
            className={styles.historyButton}
            Element="button"
            type="button"
            variant="ghost"
            size="sm"
            iconOnly
            aria-label={label}
            disabled={
              action === 'undo' ? !current.canUndo() : !current.canRedo()
            }
            onClick={() => {
              cancelMove?.()
              current[action]()
            }}
          >
            <CustomIcon
              aria-hidden
              className="h-4 w-4"
              name={action === 'undo' ? 'arrowLeft' : 'arrowRight'}
            />
            <HeaderTooltip>{label}</HeaderTooltip>
          </ActionButton>
        )
      })}
    </>
  )
}
