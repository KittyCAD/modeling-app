import type { ExtensionModule } from '../extension-api.ts'

export const activate: ExtensionModule['activate'] = ({ contribute, factory, workspace }) =>
  factory({
    create: () => ({
      exports: undefined,
      items: [
        contribute(workspace.header, { id: 'workspace', label: 'Plankton', appearance: 'brand', order: 0 }),
        contribute(workspace.header, { id: 'open-demo', label: 'Load extension', action: 'toggle-demo', order: 100 }),
        contribute(workspace.status, { id: 'local-workspace', label: 'Local workspace', order: 0 }),
      ],
    }),
  })
