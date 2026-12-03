import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { PATHS } from '@src/lib/paths'
import { getSettingsPath } from '@src/lib/settings/settingsPath'
import type { AppHeaderItemProps } from '@src/registry/contracts/appHeader'
import { routerService } from '@src/registry/contracts/router'

export function SettingsHeaderLink({ app }: AppHeaderItemProps) {
  useSignals()
  const pathname = app.registry.required(routerService).location.value.pathname
  const executingPath = app.project?.executingPathSignal.value?.value
  const activeFileRoutePath = executingPath
    ? `${PATHS.FILE}/${encodeURIComponent(executingPath)}`
    : undefined
  return (
    <ActionButton
      Element="link"
      to={getSettingsPath(pathname, activeFileRoutePath)}
      iconStart={{ icon: 'settings', bgClassName: 'bg-transparent' }}
      data-testid="settings-link"
      className="self-center gap-1 border-none bg-transparent px-2 py-1 text-sm text-2 hover:bg-3"
    >
      Settings
    </ActionButton>
  )
}
