import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'
import { Menu } from '@headlessui/react'
import { HeaderMenu } from '@src/components/layout/Panel/HeaderMenu'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
import type { AreaPreset, Arrangement } from '@src/lib/workspaces/layout'
import { revealEditorArea } from '@src/lib/workspaces/automation'
import { isErr, reportRejection } from '@src/lib/trap'
import { switchWorkspace } from '@src/lib/workspaces/workspaceSwitch'
import type { WorkspaceSelection } from '@src/lib/workspaces/tabs'
import { useSignals } from '@preact/signals-react/runtime'
import toast from 'react-hot-toast'
import styles from './AreaNavigation.module.css'

export function AreaNavigation({
  preset,
  arrangement,
  selection,
  lockedFile,
  choices,
  label,
}: {
  preset: AreaPreset
  arrangement: Arrangement
  selection?: WorkspaceSelection
  lockedFile?: string
  choices: readonly AreaContribution[]
  label: string
}) {
  useSignals()
  const { destination, shortcuts } = preset
  const current = selection?.value
  const canSwitch =
    destination &&
    selection &&
    current?.arrangement === arrangement &&
    (lockedFile
      ? !!current.openFile
      : current.options.some((option) => option.id === destination.id))
  const available =
    shortcuts?.flatMap((shortcut) => {
      const area = choices.find((item) => item.id === shortcut.id)
      if (!area) return []
      const open = () => {
        if (selection && selection.peek()?.arrangement !== arrangement) return
        const result = revealEditorArea(arrangement, area)
        if (isErr(result)) toast.error(result.message)
      }
      return [
        {
          id: area.id,
          name: shortcut.label ?? area.label,
          icon: area.icon,
          open,
        },
      ]
    }) ?? []
  const menuName = label + ' shortcuts'
  return (
    <>
      {available.length > 0 && (
        <AreaMenu persistent>
          <div
            className={styles.compact}
            onKeyDownCapture={(event) =>
              event.key === 'Escape' &&
              event.currentTarget.querySelector('button')?.focus()
            }
          >
            <HeaderMenu buttonLabel={menuName}>
              {available.map(({ id, name, open }) => (
                <Menu.Item key={id}>
                  <button type="button" className="menuButton" onClick={open}>
                    {name}
                  </button>
                </Menu.Item>
              ))}
            </HeaderMenu>
          </div>
          <div role="group" aria-label={menuName} className={styles.row}>
            {available.map(({ id, name, icon, open }) => (
              <ActionButton
                key={id}
                Element="button"
                type="button"
                variant="ghost"
                size="sm"
                iconOnly={!!icon}
                aria-label={name}
                onClick={open}
              >
                {icon ? <CustomIcon name={icon} aria-hidden /> : name}
                <Tooltip position="bottom" keepInViewport>
                  Open {name}
                </Tooltip>
              </ActionButton>
            ))}
          </div>
        </AreaMenu>
      )}
      {canSwitch && (
        <div className="flex shrink-0 items-center justify-end border-t b-4 p-2">
          <ActionButton
            Element="button"
            type="button"
            variant="primary"
            size="sm"
            onClick={() => {
              if (selection.peek()?.arrangement === arrangement)
                void switchWorkspace(selection, destination.id, {
                  file: lockedFile,
                }).catch(reportRejection)
            }}
          >
            <CustomIcon name="arrowRight" aria-hidden="true" />
            <span>{destination.label}</span>
          </ActionButton>
        </div>
      )}
    </>
  )
}
