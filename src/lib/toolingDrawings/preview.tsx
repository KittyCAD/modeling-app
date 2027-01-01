import { createRoot } from 'react-dom/client'
import { Registry } from 'plankton'
import '@src/index.css'
import { Logo } from '@src/components/Logo'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createSettings } from '@src/lib/settings/initialSettings'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import { Review } from '@src/lib/toolingDrawings/Review'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'
import wasmExtension from '@src/registry/extensions/wasm'

// Only the browser path utilities are needed. KCL reads the in-memory sample.
async function openSample(container: HTMLElement) {
  await moduleFsViaModuleImport({ type: StorageName.OPFS, options: {} })
  const registry = new Registry()
  await registry.configure(wasmExtension)
  const wasm = registry.get(wasmPromiseFacet)
  if (!wasm) {
    container.textContent = 'Could not load the KCL runtime.'
    return
  }
  const settings = jsAppSettings(createSettings())
  createRoot(container).render(
    <>
      <header className="flex items-center gap-3 border-b b-4 px-3 py-2 text-sm">
        <Logo aria-label="Zoo" className="h-4 w-auto text-primary" />
        <h1 className="m-0 text-sm font-medium">Tooling layout</h1>
        <a
          href="/?workspace=tooling"
          target="_blank"
          rel="noopener noreferrer"
          className="ml-auto text-xs text-link"
        >
          Open in Studio
        </a>
      </header>
      <main className="min-h-0 flex-1">
        <Review wasm={wasm} settings={settings} />
      </main>
    </>
  )
}

const container = document.getElementById('root')
if (container) {
  openSample(container).catch(() => {
    container.textContent = 'Could not open the sample. Reload to try again.'
  })
}
