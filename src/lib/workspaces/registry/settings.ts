import { Setting } from '@src/lib/settings/Setting'
import type { ExtensionSettingsContribution } from '@src/lib/settings/extensionSettings'
import type { Workspace } from '@src/lib/workspaces/layout'
import { isWorkspaceLibrary, readWorkspaces } from '@src/lib/workspaces/library'
import { WorkspaceSettings } from '@src/lib/workspaces/WorkspaceSettings'

export type StartupWorkspace = 'automatic' | 'home' | 'libraries'

function readStartupWorkspace(value: unknown): StartupWorkspace | undefined {
  if (value === 'automatic' || value === 'home' || value === 'libraries')
    return value
}

export const workspaceSettings = {
  layout: {
    startupWorkspace: {
      createSetting: () =>
        new Setting<StartupWorkspace>({
          defaultValue: 'automatic',
          title: 'Startup workspace',
          description:
            'Choose which workspace opens when Zoo starts. Automatic uses the default for your account.',
          hideOnLevel: 'project',
          validate: (value) => readStartupWorkspace(value) !== undefined,
          commandConfig: {
            inputType: 'options',
            defaultValueFromContext: (context) =>
              context.layout.startupWorkspace.current,
            options: [
              { name: 'Automatic', value: 'automatic' },
              { name: 'Home', value: 'home' },
              { name: 'Libraries', value: 'libraries' },
            ],
          },
        }),
      userToml: {
        sectionKey: 'layout',
        tomlKey: 'startup_workspace',
        fromToml: readStartupWorkspace,
        toToml: readStartupWorkspace,
      },
    },
    workspaces: {
      createSetting: () =>
        new Setting<readonly Workspace[]>({
          defaultValue: [],
          title: 'Manage Workspaces',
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
