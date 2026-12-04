import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { EXPORT_MODEL_LABEL } from '@src/lib/constants'
import { isDesktop } from '@src/lib/isDesktop'
import {
  createModelingMenuTargets,
  modelingMenuTargetsService,
} from '@src/lib/kcl/modeling/projectMenuActions'
import { getRelativePathIfContained } from '@src/lib/paths'
import {
  type ProjectMenuItem,
  type ProjectMenuItemProps,
  projectMenuItemsFacet,
} from '@src/lib/projectSession/next/projectMenu'
import { observations as settings } from '@src/registry/contracts/settings'
import { contribute, factory, provide } from 'plankton'
import { useState } from 'react'

/** Project-menu actions choose a view explicitly when more than one owns a model. */
export const modelingProjectMenuActions = factory({
  key: 'kcl-project-menu-actions',
  dependencies: { settings },
  create: ({ settings }) => {
    const targets = createModelingMenuTargets()
    return {
      exports: { register: targets.register },
      items: [
        provide(modelingMenuTargetsService, targets.targets),
        contribute(
          projectMenuItemsFacet,
          (): ProjectMenuItem => ({
            id: 'kcl.export',
            group: 'files',
            order: 20,
            Component: (props) => (
              <ModelActionMenuItem
                {...props}
                targets={targets}
                action="Export"
              />
            ),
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
            Component: (props) => (
              <ModelActionMenuItem {...props} targets={targets} action="Make" />
            ),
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
  targets,
}: Pick<ProjectMenuItemProps, 'session' | 'className' | 'close'> & {
  action: 'Export' | 'Make'
  targets: ReturnType<typeof createModelingMenuTargets>
}) {
  useSignals()
  const available = targets.targets.value.filter(
    (target) => target.projectRoot === session.project.value.contents.path
  )
  const [chosen, choose] = useState<(typeof targets.targets.value)[number]>()
  const target = chosen
    ? available.find((item) => item === chosen)
    : available.length === 1
      ? available[0]
      : undefined
  const command = target?.commands.value.find(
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
            {available.map((item, index) => (
              <option key={item.id} value={item.id}>
                {item.source
                  ? (getRelativePathIfContained(
                      session.project.value.contents.path,
                      item.source
                    ) ?? item.source)
                  : 'Untitled'}{' '}
                (view {index + 1})
              </option>
            ))}
          </select>
        </label>
      )}
      <ActionButton
        Element="button"
        className={className}
        disabled={!command || command.disabled || session.signal.aborted}
        title={!command ? 'Choose a connected Modeling view' : undefined}
        onClick={() => {
          if (
            !command ||
            command.disabled ||
            !target ||
            session.signal.aborted ||
            !targets.targets.peek().includes(target)
          )
            return
          target.select(command)
          close()
        }}
      >
        {action === 'Export' ? EXPORT_MODEL_LABEL : 'Make current part'}
      </ActionButton>
    </li>
  )
}
