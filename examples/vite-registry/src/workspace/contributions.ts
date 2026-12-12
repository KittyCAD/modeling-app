import type { WorkspaceExtension } from './extension-api.ts'
import { workspaceHeader } from './header.ts'
import { workspaceLayout } from './layout.ts'
import { showCanvasGrid } from './settings.ts'
import { themeSetting } from '../ui/theme.ts'
import { workspaceStatus } from './status-bar.ts'

export const activate: WorkspaceExtension['activate'] = ({ contribute, factory, workspace }) =>
  factory({
    dependencies: { layout: workspaceLayout },
    create: ({ layout }) => ({
      exports: undefined,
      items: [
        workspaceHeader,
        workspaceStatus,
        contribute(workspace.settings, showCanvasGrid),
        contribute(workspace.settings, themeSetting),
        contribute(workspace.layout, layout),
      ],
    }),
  })
