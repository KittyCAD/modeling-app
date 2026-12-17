import { selectCommand } from '@src/lib/commandUtils'
import { ActionButton } from '@src/components/ActionButton'
import {
  getEnvironmentLabel,
  isNonStandardEnvironment,
} from '@src/components/environment/utils'
import env, {
  getApiSubdomainOverride,
  getBrowserApiOverrideDomain,
} from '@src/env'
import { useApp } from '@src/lib/boot'
import { IS_STAGING_OR_DEBUG } from '@src/routes/utils'

export function EnvironmentChip() {
  let label = getEnvironmentLabel(env().VITE_ZOO_BASE_DOMAIN, [
    new URL(env().VITE_KITTYCAD_WEBSOCKET_URL ?? ''),
    new URL(env().VITE_ZOOKEEPER_WEBSOCKET_URL ?? ''),
  ])
  const apiSubdomain = getApiSubdomainOverride()
  if (apiSubdomain) label += ` + ${apiSubdomain}`
  const textClassName = isNonStandardEnvironment(label, !IS_STAGING_OR_DEBUG)
    ? 'text-destroy-80 dark:text-destroy-20 hover:text-destroy-90 dark:hover:text-destroy-10 focus:text-destroy-90 dark:focus:text-destroy-10'
    : 'text-chalkboard-80 dark:text-chalkboard-30 hover:text-chalkboard-100 dark:hover:text-chalkboard-10 focus:text-chalkboard-100 dark:focus:text-chalkboard-10'
  return (
    <div
      className={`flex items-center px-2 py-1 text-xs rounded-none border-none hover:bg-chalkboard-30 dark:hover:bg-chalkboard-80 focus:bg-chalkboard-30 dark:focus:bg-chalkboard-80 focus:outline-none focus-visible:ring-2 focus:ring-primary focus:ring-opacity-50 ${textClassName}`}
    >
      <span className="">{label}</span>
    </div>
  )
}

export function EnvironmentDescription() {
  const { commands } = useApp()
  const fullEnvironmentName = env().VITE_ZOO_BASE_DOMAIN
  return (
    <div className="absolute left-2 bottom-full mb-1 flex-col gap-1 align-stretch bg-chalkboard-10 dark:bg-chalkboard-90 rounded shadow-lg border border-solid border-chalkboard-20/50 dark:border-chalkboard-80/50 text-sm">
      <div
        className={`flex flex-col p-2 mb-2 rounded-t-sm bg-chalkboard-20 text-chalkboard-100 dark:bg-chalkboard-80 dark:text-chalkboard-10`}
      >
        <div className="flex flex-row justify-between items-center">
          <h2 className="text-sm font-sans font-normal">Environment</h2>
          <p
            data-testid="environment"
            className="text-xs rounded-sm flex flex-row items-center"
          >
            <ActionButton
              Element="button"
              onClick={() => {
                const environment = env().VITE_ZOO_BASE_DOMAIN
                if (environment) {
                  selectCommand(commands, {
                    groupId: 'application',
                    name: 'switch-environments',
                    argDefaultValues: {
                      environment,
                    },
                  })
                }
              }}
              iconEnd={{ icon: 'sketch', bgClassName: '!bg-transparent' }}
              className="ml-1 py-0.5 pr-0.5"
            >
              {fullEnvironmentName}
            </ActionButton>
          </p>
        </div>
      </div>
      <ul>
        <li className="flex flex-col px-2 py-2 gap-1 last:mb-0 ">
          <p className="text-default">API</p>{' '}
          <p className="text-2 flex flex-row justify-between items-center">
            <span className="flex-1 min-w-0 truncate">
              {env().VITE_ZOO_API_BASE_URL}
            </span>
            {(window.electron || getBrowserApiOverrideDomain()) && (
              <ActionButton
                Element="button"
                aria-label="Override API"
                onClick={() => {
                  selectCommand(commands, {
                    groupId: 'application',
                    name: 'override-api',
                  })
                }}
                iconEnd={{ icon: 'sketch', bgClassName: '!bg-transparent' }}
                className="ml-3 p-0.5 pr-2 flex-shrink-0"
              />
            )}
          </p>
        </li>
        <li className="flex flex-col px-2 py-2 gap-1 last:mb-0 ">
          <p className="text-chalkboard-100 dark:text-chalkboard-10">Engine</p>{' '}
          <p className="text-chalkboard-60 dark:text-chalkboard-40 flex flex-row justify-between items-center">
            <span className="flex-1 min-w-0 truncate">
              {env().VITE_KITTYCAD_WEBSOCKET_URL}
            </span>
            <ActionButton
              Element="button"
              onClick={() => {
                selectCommand(commands, {
                  groupId: 'application',
                  name: 'override-engine',
                  argDefaultValues: {
                    url: env().VITE_KITTYCAD_WEBSOCKET_URL,
                  },
                })
              }}
              iconEnd={{ icon: 'sketch', bgClassName: '!bg-transparent' }}
              className="ml-3 p-0.5 pr-2 flex-shrink-0"
            />
          </p>
        </li>
        <li className="flex flex-col px-2 py-2 gap-1 last:mb-0 ">
          <p className="text-chalkboard-100 dark:text-chalkboard-10">
            Zookeeper
          </p>{' '}
          <p className="text-chalkboard-60 dark:text-chalkboard-40 flex flex-row justify-between items-center">
            <span className="flex-1 min-w-0 truncate">
              {env().VITE_ZOOKEEPER_WEBSOCKET_URL}
            </span>
            <ActionButton
              Element="button"
              onClick={() => {
                selectCommand(commands, {
                  groupId: 'application',
                  name: 'override-zookeeper',
                  argDefaultValues: {
                    url: env().VITE_ZOOKEEPER_WEBSOCKET_URL,
                  },
                })
              }}
              iconEnd={{ icon: 'sketch', bgClassName: '!bg-transparent' }}
              className="ml-3 p-0.5 pr-2 flex-shrink-0"
            />
          </p>
        </li>
      </ul>
    </div>
  )
}
