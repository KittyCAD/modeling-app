import type { ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import type { InterfaceTool } from '@src/lib/apiAccount/shortcuts'
import { reportRejection } from '@src/lib/trap'
import styles from './Interface.module.css'

export function Interface({
  tools,
}: {
  tools: ReadonlySignal<readonly InterfaceTool[]>
}) {
  useSignals()
  if (!tools.value.length)
    return (
      <p className="p-3 text-sm text-2">Interface tools are unavailable.</p>
    )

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
