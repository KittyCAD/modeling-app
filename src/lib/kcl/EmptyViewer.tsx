import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import OpenProjectsButton from '@src/lib/designAreas/OpenProjectsButton'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { selectedTab } from '@src/lib/workspaces/tabs'
import styles from './EmptyViewer.module.css'

export function EmptyViewer() {
  useSignals()
  const { registry } = useApp()
  const tabs = registry.optional(workspaceTabsService)
  const tab = tabs && selectedTab(tabs)
  const file = tab?.scope === 'project' ? tab.file : undefined
  const browsing = tab?.scope === 'global'
  return (
    <div className={styles.empty}>
      <CustomIcon name="model" className="h-12 w-12" aria-hidden />
      {browsing ? (
        <div className="max-w-60">
          <h2 className="mb-1 mt-0 text-base font-semibold text-default">
            Start a design
          </h2>
          Select a project and a KCL file to preview the model.
        </div>
      ) : (
        <>
          {file && <strong className="break-all text-default">{file}</strong>}
          Select a KCL file to model it or open a STEP file in 3D Viewer.
        </>
      )}
      {browsing && <OpenProjectsButton />}
    </div>
  )
}
