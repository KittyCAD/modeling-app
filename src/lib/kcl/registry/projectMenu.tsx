import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { EXPORT_MODEL_LABEL } from '@src/lib/constants'
import { isDesktop } from '@src/lib/isDesktop'
import type {
  ContextualCommandRegistration,
  ContextualCommandsService,
} from '@src/lib/commands/contextual'
import type { Command } from '@src/lib/commandTypes'
import { getRelativePathIfContained } from '@src/lib/paths'
import {
  type ProjectMenuItem,
  type ProjectMenuItemProps,
  projectMenuItemsFacet,
} from '@src/lib/projectSession/next/projectMenu'
import { observeService } from '@src/registry/inputs'
import {
  commandSystemService,
  contextualCommandsService,
} from '@src/registry/contracts/commands'
import { machineManagerService } from '@src/registry/contracts/machineManager'
import { observations as settings } from '@src/registry/contracts/settings'
import { contribute, factory } from 'plankton'
import { useState } from 'react'

/** Project-menu actions choose a view explicitly when more than one owns a model. */
export const modelingProjectMenuActions = factory({
  key: 'kcl-project-menu-actions',
  dependencies: {
    settings,
    contextual: observeService(contextualCommandsService),
    commands: observeService(commandSystemService),
    machines: observeService(machineManagerService),
  },
  create: ({ settings, contextual, commands, machines }) => {
    function openCommand(command: Command) {
      const system = commands.current.value
      system?.send({ type: 'Open' })
      system?.send({ type: 'Select command', data: { command } })
    }
    function MenuItem(
      props: ProjectMenuItemProps & { action: 'Export' | 'Make' }
    ) {
      useSignals()
      return (
        <ModelActionMenuItem
          {...props}
          registrations={contextual.current.value?.registrations}
          openCommand={openCommand}
          canRun={() =>
            props.action === 'Export' ||
            Boolean(machines.current.value?.manager.machines.length)
          }
        />
      )
    }
    return {
      items: [
        contribute(
          projectMenuItemsFacet,
          (): ProjectMenuItem => ({
            id: 'kcl.export',
            group: 'files',
            order: 20,
            Component: (props) => <MenuItem {...props} action="Export" />,
          })
        ),
        contribute(
          projectMenuItemsFacet,
          (): ProjectMenuItem => ({
            id: 'kcl.make',
            group: 'files',
            order: 40,
            isVisible: () =>
              isDesktop() &&
              !!settings.settingsService.current.value?.current.value.app
                .machineApi.currentSignal.value,
            Component: (props) => <MenuItem {...props} action="Make" />,
          })
        ),
      ],
    }
  },
})

export function ModelActionMenuItem({
  action,
  session,
  className,
  close,
  registrations,
  openCommand,
  canRun = () => true,
}: Pick<ProjectMenuItemProps, 'session' | 'className' | 'close'> & {
  action: 'Export' | 'Make'
  registrations?: ContextualCommandsService['registrations']
  openCommand: (command: Command) => void
  canRun?: () => boolean
}) {
  useSignals()
  const available = (registrations?.value ?? []).filter(
    ({ source }) => source.document?.projectLifetime === session.signal
  )
  const [chosen, choose] = useState<ContextualCommandRegistration>()
  const target = chosen
    ? available.find((item) => item === chosen)
    : available.length === 1
      ? available[0]
      : undefined
  const command = target?.source.commands.value.find(
    (item) => item.groupId === 'modeling' && item.name === action
  )
  return (
    <li className="contents">
      {(available.length > 1 || (chosen && !available.includes(chosen))) && (
        <label className="px-2 text-sm">
          {action === 'Export' ? 'Export from' : 'Make from'}
          <select
            aria-label={`${action} Modeling view`}
            value={target?.id ?? ''}
            onChange={(event) =>
              choose(available.find((item) => item.id === event.target.value))
            }
          >
            <option value="" disabled>
              Choose a Modeling view
            </option>
            {available.map((item, index) => {
              const path = item.source.document?.path
              return (
                <option key={item.id} value={item.id}>
                  {path
                    ? (getRelativePathIfContained(
                        session.project.value.contents.path,
                        path
                      ) ?? path)
                    : 'Untitled'}{' '}
                  (view {index + 1})
                </option>
              )
            })}
          </select>
        </label>
      )}
      <ActionButton
        Element="button"
        className={className}
        disabled={
          !command || command.disabled || session.signal.aborted || !canRun()
        }
        title={!command ? 'Choose a connected Modeling view' : undefined}
        onClick={() => {
          if (
            !command ||
            command.disabled ||
            !target ||
            session.signal.aborted ||
            !registrations?.peek().includes(target) ||
            !canRun()
          )
            return
          target.activate()
          openCommand(command)
          close()
        }}
      >
        {action === 'Export' ? EXPORT_MODEL_LABEL : 'Make current part'}
      </ActionButton>
    </li>
  )
}
