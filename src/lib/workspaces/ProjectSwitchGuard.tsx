import { prepareProjectSwitch } from '@src/lib/workspaces/projectSwitch'
import { useApp } from '@src/lib/boot'
import { projectSwitchGuardsFacet } from '@src/lib/workspaces/registry/contract'
import { useNavigationConfirmation } from '@src/registry/extensions/router/RouterServiceSync'

/** Protect project changes before the destination's loader can replace the active opening. */
export function ProjectSwitchGuard() {
  const { registry } = useApp()
  useNavigationConfirmation((from, to) =>
    prepareProjectSwitch(() => registry.get(projectSwitchGuardsFacet), from, to)
  )
  return null
}
