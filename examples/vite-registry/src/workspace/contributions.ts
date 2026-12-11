import type { WorkspaceExtension } from './extension-api.ts'
import { workspaceHeader, workspaceLeave } from './header.ts'
import { workspaceLayout } from './layout.ts'
import { workspaceStatus } from './status-bar.ts'

export const activate: WorkspaceExtension['activate'] = ({ contribute, factory, workspace }) =>
  factory({
    dependencies: { layout: workspaceLayout },
    create: ({ layout }) => ({
      exports: undefined,
      items: [
        workspaceHeader,
        workspaceLeave,
        workspaceStatus,
        contribute(workspace.layout, layout),
      ],
    }),
  })
