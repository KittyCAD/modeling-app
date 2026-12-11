import type { WorkspaceExtension } from './extension-api.ts'
import { workspaceHeader } from './header.ts'
import { workspaceStatus } from './status-bar.ts'

export const activate: WorkspaceExtension['activate'] = ({ factory }) =>
  factory({
    create: () => ({
      exports: undefined,
      items: [workspaceHeader, workspaceStatus],
    }),
  })
