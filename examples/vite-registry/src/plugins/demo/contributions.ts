import type { WorkspaceExtension } from '../../workspace/extension-api.ts'

export const demoAction = 'toggle-demo'

export const activate: WorkspaceExtension['activate'] = ({ contribute, factory, workspace }) =>
  factory({
    create: () => ({
      exports: undefined,
      items: [
        contribute(workspace.header, { id: 'open-demo', label: 'Load extension', action: demoAction, order: 100 }),
      ],
    }),
  })
