import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { isErr } from '@src/lib/trap'
import { openAndRevealArea } from '@src/lib/workspaces/automation'
import { workspaceAreas } from '@src/lib/workspaces/matching'
import {
  workspaceAreasFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import toast from 'react-hot-toast'
import styles from './DesignAreas.module.css'

export default function OpenProjectsButton() {
  useSignals()
  const { registry } = useApp()
  const active = registry.optional(workspaceTabsService)?.selection.value
  if (!active) return null
  const projects = workspaceAreas(
    registry.observe(workspaceAreasFacet).value,
    active.workspace
  ).find((area) => area.id === 'cad' && area.scope === 'global')
  if (!projects) return null

  return (
    <ActionButton
      Element="button"
      type="button"
      variant="primary"
      className={styles.openProjects}
      onClick={() => {
        const result = openAndRevealArea(active.arrangement, projects)
        if (isErr(result)) {
          toast.error('Enlarge the window or collapse a pane to open Projects.')
        }
      }}
    >
      <CustomIcon name="folderOpen" aria-hidden />
      Open Projects
    </ActionButton>
  )
}
