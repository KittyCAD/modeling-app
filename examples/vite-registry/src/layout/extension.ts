import { contribute, contributeFrom, factory } from '../core/architecture.ts'
import { workspace } from '../workspace/contract.ts'
import type { LayoutCatalog } from './catalog.ts'
import { defaultAreas } from './default-areas.ts'
import { createWorkspacePicker } from './picker.ts'

export function createLayoutExtension(catalog: LayoutCatalog) {
  return factory({
    create() {
      const picker = createWorkspacePicker(catalog)
      return {
        exports: undefined,
        items: [
          ...defaultAreas.map((area) => contribute(workspace.areaTypes, area)),
          contributeFrom(workspace.header, () => ({
            id: 'workspace-picker', label: 'Workspaces', element: picker.root, order: 120,
            hidden: catalog.transient.value,
          })),
        ],
        dispose: picker.dispose,
      }
    },
  })
}
