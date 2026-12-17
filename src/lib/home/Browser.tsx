import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { libraryProjectWorkspaceFacet } from '@src/lib/home/registry/contract'
import type { GlobalAreaProps } from '@src/lib/workspaces/registry/contract'
import { routerService } from '@src/registry/contracts/router'

const empty =
  'flex h-full w-full flex-col items-center justify-center gap-3 overflow-auto p-4 text-center text-sm text-2'

export function EmptyFiles() {
  return (
    <div className={empty}>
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
    <div className={empty}>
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
