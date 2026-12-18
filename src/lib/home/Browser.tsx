import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { libraryProjectWorkspaceFacet } from '@src/lib/home/registry/contract'
import type { GlobalAreaProps } from '@src/lib/workspaces/registry/contract'
import { routerService } from '@src/registry/contracts/router'
import styles from './Browser.module.css'

export function EmptyFeatures() {
  return (
    <div className={styles.empty}>
      <CustomIcon name="model" className="h-7 w-7" aria-hidden />
      <p>Open a KCL model to see its sketches and features.</p>
    </div>
  )
}

export function EmptyViews() {
  return <div className={styles.empty}>Open a model to save camera views.</div>
}

export function EmptyCode() {
  return <div className={styles.empty}>Select a file to edit its code.</div>
}

export function EmptyChat() {
  return (
    <div className={styles.empty}>
      <div className="bg-img-mel h-12 w-12 rounded-md" aria-hidden />
      <p>Open a project to chat with Zookeeper.</p>
    </div>
  )
}

export function EmptyFiles() {
  return (
    <div className={styles.empty}>
      <CustomIcon name="folder" className="h-7 w-7" aria-hidden />
      Select a project to browse its files.
    </div>
  )
}

export function EmptyViewer({ libraries }: GlobalAreaProps) {
  useSignals()
  const { registry } = useApp()
  const location = registry.required(routerService).location.value
  const file = new URLSearchParams(location.search).get('file')
  const browsing =
    libraries != null && !registry.observe(libraryProjectWorkspaceFacet).value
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
