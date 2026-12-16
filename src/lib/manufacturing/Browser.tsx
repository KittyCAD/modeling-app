import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { routerService } from '@src/registry/contracts/router'
import styles from './Factory.module.css'

export function EmptyFiles() {
  return (
    <div className={styles.empty}>
      <CustomIcon name="folder" className="h-7 w-7" aria-hidden />
      Select a project to browse its files.
    </div>
  )
}

export function EmptyViewer() {
  useSignals()
  const location = useApp().registry.required(routerService).location.value
  const file = new URLSearchParams(location.search).get('file')
  return (
    <div className={styles.empty}>
      <CustomIcon name="model" className="h-12 w-12" aria-hidden />
      {file && <strong className="break-all text-default">{file}</strong>}
      {file && /\.ste?p$/i.test(file)
        ? 'STEP files can be quoted without a preview.'
        : 'Select a KCL file to preview the model.'}
    </div>
  )
}
