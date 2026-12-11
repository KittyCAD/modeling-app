import type { WorkspaceExtension } from '../../../workspace/extension-api.ts'
import { name, engine } from './labels.ts'

export const activate: WorkspaceExtension['activate'] = ({ factory, contribute, workspace }) => {
  const details = factory({
    create: () => ({ exports: { name, engine } }),
  })

  return factory({
    dependencies: { details },
    create: ({ details }) => ({
      exports: undefined,
      items: [
        contribute(workspace.header, { id: 'demo-extension', label: details.name, order: 50 }),
        contribute(workspace.status, { id: 'demo-engine', label: details.engine, appearance: 'active', order: 50 }),
      ],
    }),
  })
}
