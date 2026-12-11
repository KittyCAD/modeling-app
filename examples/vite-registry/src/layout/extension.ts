import { contribute, factory } from '../core/architecture.ts'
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
          contribute(workspace.header, {
            id: 'workspace-picker', label: 'Workspaces', element: picker.root, order: 120,
          }),
        ],
        dispose: picker.dispose,
      }
    },
  })
}
