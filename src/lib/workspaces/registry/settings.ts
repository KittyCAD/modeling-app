import { Setting } from '@src/lib/settings/Setting'
import type { ExtensionSettingsContribution } from '@src/lib/settings/extensionSettings'
import type { Workspace } from '@src/lib/workspaces/layout'
import { isWorkspaceLibrary, readWorkspaces } from '@src/lib/workspaces/library'
import {
  StartupWorkspace,
  WorkspaceSettings,
} from '@src/lib/workspaces/WorkspaceSettings'

function workspaceId(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : undefined
}

export const workspaceSettings = {
  layout: {
    startupWorkspace: {
      createSetting: () =>
        new Setting<string | undefined>({
          defaultValue: undefined,
          title: 'Startup workspace',
          description:
            'Choose which workspace opens on the next launch. Automatic follows the default for your account.',
          hideOnLevel: 'project',
          validate: (value) =>
            value === undefined || workspaceId(value) !== undefined,
          Component: StartupWorkspace,
        }),
      userToml: {
        sectionKey: 'layout',
        tomlKey: 'startup_workspace',
        fromToml: workspaceId,
        toToml: workspaceId,
      },
    },
    workspaces: {
      createSetting: () =>
        new Setting<readonly Workspace[]>({
          defaultValue: [],
          title: 'Manage Workspaces',
          feedback: 'Updated personal Workspaces.',
          hideOnLevel: 'project',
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
