import { Setting } from '@src/lib/settings/Setting'
import type { ExtensionSettingsContribution } from '@src/lib/settings/extensionSettings'
import type { Workspace } from '@src/lib/workspaces/layout'
import { isWorkspaceLibrary, readWorkspaces } from '@src/lib/workspaces/library'
import { WorkspaceSettings } from '@src/lib/workspaces/WorkspaceSettings'

export const workspaceSettings = {
  layout: {
    workspaces: {
      createSetting: () =>
        new Setting<readonly Workspace[]>({
          defaultValue: [],
          title: 'Manage Workspaces',
          hideOnLevel: 'project',
          hideWithoutFeature: 'zds_project_shell_refactor',
          validate: isWorkspaceLibrary,
          Component: WorkspaceSettings,
        }),
      userToml: {
        sectionKey: 'layout',
        tomlKey: 'workspaces',
        fromToml: readWorkspaces,
        toToml: (value) =>
          isWorkspaceLibrary(value) ? JSON.stringify(value) : undefined,
      },
    },
  },
} satisfies ExtensionSettingsContribution
