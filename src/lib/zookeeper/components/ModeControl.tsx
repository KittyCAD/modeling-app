import { Popover } from '@headlessui/react'
import { CustomIcon } from '@src/components/CustomIcon'
import { createContext, useContext } from 'react'
import { useSelector } from '@xstate/react'
import { useSignals } from '@preact/signals-react/runtime'
import type {
  MlCopilotModeId,
  MlCopilotModeOption,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import styles from './ModeControl.module.css'
export const getModeOption = (
  mode: MlCopilotModeId | undefined,
  modeOptions?: MlCopilotModeOption[]
): MlCopilotModeOption | undefined =>
  modeOptions?.find((option) => option.id === mode)

export const getSelectableModeOption = (
  mode: MlCopilotModeId | undefined,
  modeOptions?: MlCopilotModeOption[]
): MlCopilotModeOption | undefined => {
  const option = getModeOption(mode, modeOptions)
  return option && !option.disabled ? option : undefined
}

export const getFirstSelectableMode = (
  modeOptions?: MlCopilotModeOption[]
): MlCopilotModeOption | undefined =>
  modeOptions?.find((option) => !option.disabled)

export interface MlCopilotModesProps {
  onClick: (mode: MlCopilotModeId) => void
  disabled: boolean
  below: boolean
  current?: MlCopilotModeId
  modeOptions: MlCopilotModeOption[]
}

const MlCopilotModes = (props: MlCopilotModesProps) => {
  const currentMode = getSelectableModeOption(props.current, props.modeOptions)
  if (!currentMode) return null
  return (
    <>
      <Popover className="relative min-w-0 max-w-full">
        <Popover.Button
          disabled={props.disabled}
          aria-label={'Zookeeper mode: ' + currentMode.label}
          data-testid="ml-copilot-efforts-button"
          className="h-7 max-w-full min-w-0 bg-transparent hover:bg-3 border-none flex flex-row items-center gap-1 m-0 px-1 rounded-full"
        >
          <CustomIcon name={currentMode.icon} className="w-4 h-4 flex-none" />
          <span className={styles.label}>{currentMode.label}</span>
          <CustomIcon
            name={props.below ? 'caretDown' : 'caretUp'}
            className="w-5 h-5 flex-none ui-open:rotate-180"
          />
        </Popover.Button>

        <Popover.Panel
          className={`absolute ${props.below ? 'top-full mt-2' : 'bottom-full mb-2'} right-0 z-20 flex flex-col gap-1 bg-default p-1 border border-3 text-xs rounded-lg shadow-lg overflow-y-auto ${styles.panel}`}
        >
          {({ close }) => (
            <>
              {props.modeOptions.map((mode) => (
                <button
                  type="button"
                  key={mode.id}
                  aria-pressed={props.current === mode.id}
                  disabled={mode.disabled}
                  onClick={() => {
                    if (mode.disabled) return
                    close()
                    props.onClick(mode.id)
                  }}
                  className={`flex w-full flex-row items-start gap-2 p-2 pr-4 rounded-md border text-left ${
                    props.current === mode.id ? 'border-primary' : ''
                  } ${
                    mode.disabled
                      ? 'cursor-not-allowed opacity-60'
                      : 'cursor-pointer hover:bg-2'
                  }`}
                  data-testid={`ml-copilot-effort-button-${mode.id}`}
                >
                  <CustomIcon
                    name={mode.icon}
                    className="w-5 h-5 shrink-0 mt-0.5"
                  />
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <span className="font-medium">{mode.label}</span>
                    <span className="text-chalkboard-70 text-[11px] leading-tight">
                      {mode.description}
                    </span>
                    {mode.disabled && (
                      <span className="text-primary text-[11px] leading-tight">
                        Upgrade your plan to use this mode.
                      </span>
                    )}
                  </div>
                </button>
              ))}
            </>
          )}
        </Popover.Panel>
      </Popover>
    </>
  )
}

export const ConversationMode = createContext<
  Pick<MlCopilotModesProps, 'current' | 'modeOptions' | 'onClick'> | undefined
>(undefined)

export function ConversationModeControl({ disabled }: { disabled: boolean }) {
  const selection = useContext(ConversationMode)
  return selection ? (
    <MlCopilotModes {...selection} disabled={disabled} below={false} />
  ) : null
}

export function projectMode(
  context: {
    modeOptions?: MlCopilotModeOption[]
    defaultMode?: MlCopilotModeId
  },
  settings: SettingsRegistryService
) {
  const stored = settings.current.value.app.zookeeperMode
  const options = context.modeOptions
  return (
    getSelectableModeOption(stored.project ?? stored.user, options)?.id ??
    getSelectableModeOption(context.defaultMode, options)?.id ??
    getFirstSelectableMode(options)?.id
  )
}

export function ProjectModeControl({
  controller,
  settings,
  disabled,
  below,
}: {
  controller: ZookeeperSessionController
  settings: SettingsRegistryService
  disabled: boolean
  below: boolean
}) {
  useSignals()
  const modes = useSelector(
    controller.actor,
    (s) => s.context,
    (a, b) => a.modeOptions === b.modeOptions && a.defaultMode === b.defaultMode
  )
  return (
    <MlCopilotModes
      current={projectMode(modes, settings)}
      modeOptions={modes.modeOptions ?? []}
      disabled={disabled}
      below={below}
      onClick={(value) =>
        settings.send({
          type: 'set.app.zookeeperMode',
          data: { level: 'project', value },
        })
      }
    />
  )
}
