import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { routerService } from '@src/registry/contracts/router'
import styles from './EmptyViewer.module.css'

export function EmptyViewer() {
  useSignals()
  const { registry } = useApp()
  const location = registry.required(routerService).location.value
  const file = new URLSearchParams(location.search).get('file')
  const browsing =
    location.pathname === '/home' &&
    !registry.optional(workspaceTabsService)?.selection.value?.workspace
      .projectWorkspaceId
  return (
    <div className={styles.empty}>
      <CustomIcon name="model" className="h-12 w-12" aria-hidden />
      {browsing ? (
        <div className="max-w-60">
          <h2 className="mb-1 mt-0 text-base font-semibold text-default">
            Start a design
          </h2>
          Open a project from Libraries or create one in Welcome.
        </div>
      ) : (
        <>
          {file && <strong className="break-all text-default">{file}</strong>}
          {file && /\.ste?p$/i.test(file)
            ? 'STEP files can be quoted without a preview.'
            : 'Select a KCL file to preview the model.'}
        </>
      )}
    </div>
  )
}
